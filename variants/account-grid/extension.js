const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const CSWAP = path.join(os.homedir(), ".local/bin/cswap");
const HERDR = "/opt/homebrew/bin/herdr";
const GH = "/opt/homebrew/bin/gh";

const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function cpuSample() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    for (const k in cpu.times) total += cpu.times[k];
    idle += cpu.times.idle;
  }
  return { idle, total };
}

function cpuPct(prev, next) {
  const total = next.total - prev.total;
  return total > 0 ? (1 - (next.idle - prev.idle) / total) * 100 : null;
}

// os.freemem()은 macOS에서 캐시까지 사용 중으로 쳐 늘 90%대가 나온다 — 활성 상태 보기와 같은 앱+와이어드+압축 기준으로 센다
function memPct(vmStat, totalBytes) {
  const pageSize = Number((vmStat.match(/page size of (\d+)/) || [])[1]);
  const pages = (label) => Number((vmStat.match(new RegExp(`${label}:\\s+(\\d+)`)) || [])[1]);
  const used = pages("Anonymous pages") - pages("Pages purgeable") + pages("Pages wired down") + pages("Pages occupied by compressor");
  const pct = ((used * pageSize) / totalBytes) * 100;
  return Number.isFinite(pct) ? pct : null;
}

function parseWorktrees(porcelain) {
  return porcelain
    .split("\n\n")
    .map((block) => ({
      path: (block.match(/^worktree (.+)$/m) || [])[1],
      branch: ((block.match(/^branch refs\/heads\/(.+)$/m) || [])[1]) || "(detached)",
    }))
    .filter((wt) => wt.path);
}

// lsof -F 출력: p<pid> 줄 뒤에 그 프로세스의 c<명령>·n<주소:포트> 줄이 따라온다
function parseListeners(lsof) {
  const found = new Map();
  let pid = null;
  let cmd = "";
  for (const line of lsof.split("\n")) {
    if (line[0] === "p") pid = line.slice(1);
    else if (line[0] === "c") cmd = line.slice(1);
    else if (line[0] === "n" && cmd.startsWith("node")) {
      const port = Number(line.slice(line.lastIndexOf(":") + 1));
      if (port) found.set(`${pid}:${port}`, { pid, port });
    }
  }
  return [...found.values()];
}

function parseCwds(lsof) {
  const cwds = {};
  let pid = null;
  for (const line of lsof.split("\n")) {
    if (line[0] === "p") pid = line.slice(1);
    else if (line[0] === "n") cwds[pid] = line.slice(1);
  }
  return cwds;
}

// 본 워크트리 경로가 .worktrees/* 의 접두사라서 가장 긴 일치를 주인으로 본다
function ownerOf(dir, worktrees) {
  return worktrees
    .filter((wt) => dir === wt.path || dir.startsWith(`${wt.path}/`))
    .sort((a, b) => b.path.length - a.path.length)[0];
}

function prSummary(pr) {
  const checks = pr.statusCheckRollup || [];
  const result = (c) => c.conclusion || c.state || c.status || "";
  const failed = checks.filter((c) => /FAIL|ERROR|CANCEL|TIMED_OUT/.test(result(c))).length;
  const pending = checks.filter((c) => !c.conclusion && /PENDING|QUEUED|IN_PROGRESS|EXPECTED/.test(result(c))).length;
  const ci = !checks.length ? "CI 없음" : failed ? `CI 실패 ${failed}` : pending ? "CI 진행 중" : "CI 통과";
  const review = { APPROVED: "승인", CHANGES_REQUESTED: "수정 요청", REVIEW_REQUIRED: "리뷰 대기" }[pr.reviewDecision];
  const notes = (pr.comments || []).length + (pr.reviews || []).length;
  return { ci, bad: failed > 0, text: [ci, review, notes ? `코멘트 ${notes}` : ""].filter(Boolean).join(" · ") };
}

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return {};
  }
};

const skillNames = (dir) => {
  try {
    return fs.readdirSync(dir).filter((name) => fs.existsSync(path.join(dir, name, "SKILL.md"))).sort();
  } catch {
    return [];
  }
};

// 설정 파일 기준의 "켜져 있는 것" — 연결 성공 여부나 실제 호출 여부는 모른다
function inventory(home, cwd) {
  const claude = path.join(home, ".claude");
  const enabled = new Set();
  for (const file of [path.join(claude, "settings.json"), path.join(cwd, ".claude/settings.json"), path.join(cwd, ".claude/settings.local.json")]) {
    for (const [id, on] of Object.entries(readJson(file).enabledPlugins || {})) on ? enabled.add(id) : enabled.delete(id);
  }
  const installed = readJson(path.join(claude, "plugins/installed_plugins.json")).plugins || {};
  const user = readJson(path.join(home, ".claude.json"));

  const mcp = new Map();
  const addMcp = (servers, source) => {
    for (const name of Object.keys(servers || {})) if (!mcp.has(name)) mcp.set(name, source);
  };
  addMcp(user.mcpServers, "사용자");
  addMcp(((user.projects || {})[cwd] || {}).mcpServers, "프로젝트");
  addMcp(readJson(path.join(cwd, ".mcp.json")).mcpServers, ".mcp.json");

  const skills = [
    { source: "프로젝트", names: skillNames(path.join(cwd, ".claude/skills")) },
    { source: "사용자", names: skillNames(path.join(claude, "skills")) },
  ];
  const plugins = [...enabled].sort();
  for (const id of plugins) {
    const entries = [].concat(installed[id] || []);
    const entry = entries.find((e) => e.projectPath === cwd) || entries.find((e) => e.scope === "user") || entries[0];
    if (!entry || !entry.installPath) continue;
    const name = id.split("@")[0];
    const dotMcp = readJson(path.join(entry.installPath, ".mcp.json"));
    addMcp(dotMcp.mcpServers || dotMcp, name);
    addMcp(readJson(path.join(entry.installPath, ".claude-plugin/plugin.json")).mcpServers, name);
    skills.push({ source: name, names: skillNames(path.join(entry.installPath, "skills")) });
  }
  return {
    mcp: [...mcp].map(([name, source]) => ({ name, source })),
    skills: skills.filter((group) => group.names.length),
    plugins: plugins.map((id) => id.split("@")[0]),
  };
}

function inventoryHtml(inv) {
  if (!inv) return "";
  const total = inv.skills.reduce((sum, group) => sum + group.names.length, 0);
  const fold = (title, body) => `<details><summary>${title}</summary>${body}</details>`;
  return [
    `<details class="card fold" data-fold="config" open><summary>Claude 구성</summary>`,
    fold(`MCP ${inv.mcp.length}`, `<ul>${inv.mcp.map((m) => `<li><span>${esc(m.name)}</span><b>${esc(m.source)}</b></li>`).join("")}</ul>`),
    fold(`스킬 ${total}`, inv.skills.map((group) => `<p class="grp"><strong>${esc(group.source)} ${group.names.length}</strong> ${esc(group.names.join(", "))}</p>`).join("")),
    fold(`플러그인 ${inv.plugins.length}`, `<p class="grp">${esc(inv.plugins.join(", "))}</p>`),
    `</details>`,
  ].join("\n");
}

const level = (pct) => (pct >= 80 ? "red" : pct >= 50 ? "yellow" : "green");

function donut(label, pct, detail) {
  const p = pct == null ? null : Math.round(Math.min(100, Math.max(0, pct)));
  const arc = p == null ? "" : `<circle cx="18" cy="18" r="15" fill="none" stroke="var(--bar-${level(p)})" stroke-width="4" stroke-linecap="round" pathLength="100" stroke-dasharray="${p} 100" transform="rotate(-90 18 18)"/>`;
  return `<div class="dn"><svg viewBox="0 0 36 36" width="36" height="36" role="img" aria-label="${label} ${p == null ? "데이터 없음" : `${p}%`}"><circle class="ring" cx="18" cy="18" r="15" fill="none" stroke-width="4"/>${arc}<text x="18" y="21.5" text-anchor="middle" font-size="10" font-weight="600" fill="currentColor">${p == null ? "–" : p}</text></svg><p><b>${label}</b><span>${esc(detail)}</span></p></div>`;
}

function diskUsage(stat) {
  if (!stat || !stat.blocks) return null;
  return { pct: (1 - stat.bavail / stat.blocks) * 100, freeGb: Math.round((stat.bavail * stat.bsize) / 2 ** 30) };
}

function usageLine(label, usage) {
  if (!usage || usage.pct == null) return `<div class="il"><span>${label}</span><div class="track"></div><b>–</b></div>`;
  const p = Math.round(Math.min(100, Math.max(0, usage.pct)));
  return `<div class="il"><span>${label}</span><div class="track" role="img" aria-label="${label} ${p}%"><div class="fill" style="width:${p}%;background:var(--bar-${level(p)})"></div></div><b>${p}%</b></div>`;
}

function accountCell(account) {
  const usage = account.usage || {};
  const fable = (usage.scoped || []).find((s) => s.name === "Fable");
  const week = usage.sevenDay;
  const name = esc(account.alias || `Account-${account.number}`);
  const clocks = [week && `리셋 ${week.clock}`, fable && (!week || fable.clock !== week.clock) && `Fable ${fable.clock}`].filter(Boolean).join(" · ");
  return `<div class="card cell${account.active ? " on" : ""}"><p class="hd"><span class="tag">${name}</span>${account.active ? "<em>사용 중</em>" : ""}<small>${esc((week && week.countdown) || "")}</small></p>${account.email ? `<p class="meta">${esc(account.email)}</p>` : ""}${usageLine("Fable", fable)}${usageLine("7일", week)}${clocks ? `<p class="meta">${esc(clocks)}</p>` : ""}</div>`;
}

const STATUS_LABEL = { working: "작업 중", idle: "대기", blocked: "입력 필요", done: "완료" };

function agentRows(agents) {
  if (!agents) return `<p class="row"><span>에이전트</span><span>데이터 없음</span></p>`;
  const rows = agents.map((a) => {
    const kind = a.agent_status === "working" ? "working" : a.agent_status === "idle" ? "idle" : "attn";
    return `<li class="${kind}"><span class="yR_limit">${esc(a.terminal_title_stripped || a.agent || a.pane_id)}</span><b>${a.tokens && a.tokens.ctx ? `<i>${esc(a.tokens.ctx)}</i>` : ""}${esc(STATUS_LABEL[a.agent_status] || a.agent_status)}</b></li>`;
  });
  return `<details class="card fold" data-fold="agents" open><summary>에이전트<span class="count">${agents.length}</span></summary><ul>${rows.join("")}</ul></details>`;
}

function worktreeCard(worktrees, pr) {
  if (!worktrees || !worktrees.length) return "";
  const rows = worktrees.map((wt) => {
    const main = wt.branch === "main" || wt.branch === "master";
    const open = `command:herdrDash.openFolder?${encodeURIComponent(JSON.stringify([wt.path]))}`;
    const ports = (wt.ports || []).map((port) => `<a class="port" href="http://localhost:${port}/">:${port}</a>`).join("");
    return `<li${wt.current ? ' class="cur"' : ""}><a class="${main ? "warn" : ""}" href="${open}" title="${esc(wt.path)} 새 창으로 열기">${main ? "⚠ " : ""}${esc(wt.branch)}</a><b>${wt.current ? "<i>현재</i>" : ""}${wt.changed ? `<i>변경 ${wt.changed}</i>` : ""}${ports}</b></li>`;
  });
  const summary = pr && prSummary(pr);
  const prRow = summary ? `<p class="row${summary.bad ? " bad" : ""}"><a href="${esc(pr.url)}">PR #${esc(pr.number)}</a><span>${esc(summary.text)}</span></p>` : "";
  return `<details class="card fold" data-fold="wt" open><summary>워크트리<span class="count">${worktrees.length}</span></summary>${prRow}<ul>${rows.join("")}</ul></details>`;
}

function bars({ accounts, cpu, mem, disk, agents, worktrees, pr }) {
  return [
    `<div class="card sys">${donut("CPU", cpu, `${os.cpus().length}코어`)}${donut("메모리", mem, `${Math.round(os.totalmem() / 2 ** 30)}GB`)}${donut("디스크", disk && disk.pct, disk ? `${disk.freeGb}G 남음` : "")}</div>`,
    accounts && accounts.length ? `<div class="grid">${accounts.map(accountCell).join("")}</div>` : `<p class="row"><span>계정</span><span>데이터 없음</span></p>`,
    worktreeCard(worktrees, pr),
    agentRows(agents),
  ].join("\n");
}

function page(barsHtml, nonce, toggled) {
  // 저장소 값은 스크립트에 그대로 박히므로 "영숫자 키: 불리언"만 통과시킨다
  const saved = Object.fromEntries(Object.entries(toggled || {}).filter(([k, v]) => /^\w+$/.test(k) && typeof v === "boolean"));
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'"><style>
body{--fg:var(--vscode-foreground);--bg:var(--vscode-sideBar-background,var(--vscode-editor-background));--muted-fg:var(--vscode-descriptionForeground);--border:color-mix(in srgb,var(--fg) 14%,transparent);--muted:color-mix(in srgb,var(--fg) 7%,transparent);--bar-green:var(--fg);--bar-yellow:#d97706;--bar-red:#dc2626;padding:10px;font-size:var(--vscode-font-size);line-height:1.4;color:var(--fg)}
.card{margin-bottom:10px;padding:12px;border:1px solid var(--border);border-radius:8px;box-shadow:0 1px 2px rgb(0 0 0 / .05)}
.card>:last-child{margin-bottom:0}
.sys{display:flex;gap:8px;padding:8px 10px}
.dn{display:flex;flex:1;align-items:center;gap:6px;min-width:0}
.dn p{min-width:0}
.dn svg{flex:none}
.dn .ring{stroke:color-mix(in srgb,var(--fg) 14%,transparent)}
.dn p{display:flex;flex-direction:column;margin:0;font-size:.85em;line-height:1.3}
.dn b{font-weight:600}
.dn span{color:var(--muted-fg)}
.fold>summary{display:flex;align-items:center;gap:8px;padding:0;list-style:none;font-size:1em;font-weight:600}
.fold>summary::-webkit-details-marker{display:none}
.fold>summary::after{content:"";flex:none;width:6px;height:6px;margin:0 2px 3px auto;border:solid var(--muted-fg);border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}
.fold[open]>summary{margin-bottom:10px}
.fold[open]>summary::after{margin-bottom:-3px;transform:rotate(-135deg)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(128px,1fr));gap:8px;margin-bottom:10px}
.cell{margin:0;padding:8px 10px;min-width:0}
.hd{display:flex;align-items:center;gap:6px;margin:0 0 4px}
.meta{overflow:hidden;margin:0 0 4px;font-size:.8em;text-overflow:ellipsis;white-space:nowrap;color:var(--muted-fg)}
.il+.meta{margin:6px 0 0}
.hd em{font-size:.8em;font-style:normal;color:var(--muted-fg)}
.hd small{margin-left:auto;font-size:.8em;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--muted-fg)}
.il{display:flex;align-items:center;gap:6px;margin-bottom:4px;font-size:.8em}
.il span{flex:none;width:30px;color:var(--muted-fg)}
.il .track{flex:1;margin:0}
.il b{flex:none;width:28px;text-align:right;font-weight:400;font-variant-numeric:tabular-nums}
summary:focus-visible{outline:2px solid var(--vscode-focusBorder);outline-offset:2px;border-radius:4px}
.tag,.count{padding:1px 7px;border:1px solid var(--border);border-radius:6px;font-size:.8em;font-weight:600;text-transform:uppercase}
.on .tag{border-color:var(--fg);color:var(--bg);background:var(--fg)}
.count{font-weight:500;color:var(--muted-fg);background:var(--muted);border-color:transparent}
.row{display:flex;justify-content:space-between;gap:8px;margin:0 0 4px;font-size:.85em;color:var(--muted-fg)}
.row span:last-child{font-variant-numeric:tabular-nums;color:var(--fg)}
.row.bad span:last-child{color:var(--bar-red)}
.row+ul{margin-top:8px;padding-top:8px;border-top:1px solid var(--border)}
a{color:inherit;text-decoration:none}
a:hover{text-decoration:underline}
a:focus-visible{outline:2px solid var(--vscode-focusBorder);outline-offset:2px;border-radius:2px}
a.warn{color:var(--bar-yellow)}
a.port{margin-left:8px;font-variant-numeric:tabular-nums;color:var(--vscode-textLink-foreground)}
li>a{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
li.cur>a{font-weight:600}
.track{height:6px;margin-bottom:10px;border-radius:999px;background:color-mix(in srgb,var(--fg) 14%,transparent);overflow:hidden}
.fill{height:100%;border-radius:999px}
ul{margin:0;padding:0;list-style:none}
li{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 0;border-top:1px solid var(--border);font-size:.9em}
li:first-child{padding-top:0;border-top:0}
li:last-child{padding-bottom:0}
li span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
li b{display:flex;flex:none;align-items:center;font-size:.9em;font-weight:500}
li i{margin-right:8px;font-style:normal;font-weight:400;font-variant-numeric:tabular-nums;color:var(--muted-fg)}
li.working b::after,li.idle b::after,li.attn b::after{content:"";order:-1;width:6px;height:6px;margin-right:6px;border-radius:50%;background:currentColor}
li.working b{color:var(--fg)}
li.working b::after{background:#2563eb}
li.idle b{color:var(--muted-fg)}
li.attn b{color:var(--bar-yellow)}
li i{order:-2}
.fold details{border-top:1px solid var(--border)}
.fold>summary+details{border-top:0}
summary{padding:8px 0;cursor:pointer;font-size:.9em;font-weight:500}
.fold>summary+details>summary{padding-top:0}
.fold details:last-of-type:not([open]) summary{padding-bottom:0}
.fold details ul{margin:0 0 8px}
.fold details li{padding:3px 0;border:0}
.fold details li b{font-weight:400;color:var(--muted-fg)}
.grp{margin:0 0 8px;font-size:.85em;line-height:1.6;color:var(--muted-fg)}
.grp strong{font-weight:600;color:var(--fg)}
a.btn{display:block;padding:7px 12px;border-radius:6px;font-size:.9em;font-weight:500;text-align:center;text-decoration:none;color:var(--bg);background:var(--fg)}
a.btn:hover{opacity:.9;text-decoration:none}
a.btn:focus-visible{outline:2px solid var(--vscode-focusBorder);outline-offset:2px}
</style></head><body>
<div id="bars">${barsHtml}</div>
<div id="inv"></div>
<a class="btn" href="command:herdrDash.open">herdr 열기</a>
<script nonce="${nonce}">/* 직접 여닫은 카드만 기억한다. 손대지 않은 카드는 마크업 기본값(계정은 사용 중만, 나머지는 열림)을 따른다 */ let inv = ""; const toggled = ${JSON.stringify(saved)}; const api = typeof acquireVsCodeApi === "function" ? acquireVsCodeApi() : null; addEventListener("click", (e) => { const s = e.target.closest && e.target.closest("summary"); const d = s && s.parentElement; if (d && d.dataset.fold) { toggled[d.dataset.fold] = !d.open; if (api) api.postMessage(toggled); } }); addEventListener("message", (e) => { document.getElementById("bars").innerHTML = e.data.bars; if (e.data.inv !== inv) document.getElementById("inv").innerHTML = inv = e.data.inv; for (const d of document.querySelectorAll("details[data-fold]")) if (d.dataset.fold in toggled) d.open = toggled[d.dataset.fold]; });</script>
</body></html>`;
}

function activate(context) {
  const vscode = require("vscode");
  const state = { accounts: null, cpu: null, mem: null, disk: null, agents: null, worktrees: null, pr: null, inv: null };
  // 같은 대시보드를 탐색기 뷰와 보조 사이드바 뷰 양쪽에 그린다
  const views = new Set();
  const visible = () => [...views].some((v) => v.visible);
  let timers = [];
  let lastCpu = cpuSample();

  // 막대만 메시지로 갈아끼운다 — html을 통째로 다시 넣으면 5초마다 웹뷰가 깜빡인다
  const paint = () => {
    const message = { bars: bars(state), inv: inventoryHtml(state.inv) };
    for (const v of views) v.webview.postMessage(message);
  };

  // 실패는 null — 해당 칸만 "데이터 없음"이나 빈 칸으로 떨어진다
  const out = (cmd, args, cwd) => new Promise((resolve) => execFile(cmd, args, { cwd, timeout: 20000 }, (err, stdout) => resolve(err ? null : stdout)));
  const json = (text) => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };
  const folder = () => {
    const first = vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0];
    return first && first.uri.fsPath;
  };

  const loadWorktrees = async (cwd) => {
    const list = parseWorktrees((await out("git", ["worktree", "list", "--porcelain"], cwd)) || "");
    const listeners = parseListeners((await out("/usr/sbin/lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn"])) || "");
    const pids = [...new Set(listeners.map((l) => l.pid))];
    const cwds = pids.length ? parseCwds((await out("/usr/sbin/lsof", ["-a", "-d", "cwd", "-Fpn", "-p", pids.join(",")])) || "") : {};
    const current = ownerOf(cwd, list);
    return Promise.all(
      list.map(async (wt) => ({
        ...wt,
        current: wt === current,
        // --no-optional-locks: 5초마다 도는 조회가 index.lock을 잡아 에이전트의 git 명령과 부딪히지 않게 한다
        changed: ((await out("git", ["--no-optional-locks", "status", "--porcelain"], wt.path)) || "").split("\n").filter(Boolean).length,
        ports: listeners.filter((l) => cwds[l.pid] && ownerOf(cwds[l.pid], list) === wt).map((l) => l.port).sort((a, b) => a - b),
      })),
    );
  };

  const tick = async () => {
    if (!visible()) return;
    const cwd = folder();
    const next = cpuSample();
    state.cpu = cpuPct(lastCpu, next);
    lastCpu = next;
    try {
      state.disk = diskUsage(fs.statfsSync(os.homedir()));
    } catch {
      state.disk = null;
    }
    paint();
    const [vmStat, agents, worktrees] = await Promise.all([out("vm_stat", []), out(HERDR, ["agent", "list"]), cwd ? loadWorktrees(cwd) : null]);
    state.mem = vmStat && memPct(vmStat, os.totalmem());
    state.agents = ((json(agents) || {}).result || {}).agents || null;
    state.worktrees = worktrees;
    paint();
  };

  const slow = async () => {
    if (!visible()) return;
    const cwd = folder();
    state.inv = cwd ? inventory(os.homedir(), cwd) : null;
    const [accounts, pr] = await Promise.all([
      out(CSWAP, ["list", "--json"]),
      cwd ? out(GH, ["pr", "view", "--json", "number,url,reviewDecision,comments,reviews,statusCheckRollup"], cwd) : null,
    ]);
    state.accounts = (json(accounts) || {}).accounts || null;
    state.pr = json(pr);
    paint();
  };

  const refresh = () => {
    tick();
    slow();
  };

  const open = () => {
    let herdr = vscode.window.terminals.find((t) => t.name === "herdr");
    if (!herdr) {
      herdr = vscode.window.createTerminal({ name: "herdr" });
      herdr.sendText("herdr");
    }
    herdr.show();
  };

  // 웹뷰 링크가 넘긴 경로는 방금 읽은 워크트리 목록에 있을 때만 연다
  const openFolder = (dir) => {
    if (!(state.worktrees || []).some((wt) => wt.path === dir)) return;
    vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(dir), { forceNewWindow: true });
  };

  const stop = () => timers.forEach(clearInterval);

  const provider = {
    resolveWebviewView(v) {
      views.add(v);
      v.webview.options = { enableScripts: true, enableCommandUris: ["herdrDash.open", "herdrDash.openFolder"] };
      v.webview.html = page(bars(state), require("crypto").randomBytes(16).toString("hex"), context.globalState.get("herdrDash.toggled"));
      v.webview.onDidReceiveMessage((toggled) => context.globalState.update("herdrDash.toggled", toggled));
      refresh();
      stop();
      timers = [setInterval(tick, 5000), setInterval(slow, 60000)];
      v.onDidChangeVisibility(refresh);
      v.onDidDispose(() => {
        views.delete(v);
        if (!views.size) stop();
      });
    },
  };

  context.subscriptions.push(
    vscode.commands.registerCommand("herdrDash.open", open),
    vscode.commands.registerCommand("herdrDash.openFolder", openFolder),
    vscode.commands.registerCommand("herdrDash.refresh", refresh),
    ...["herdrDash.view", "herdrDash.side"].map((id) => vscode.window.registerWebviewViewProvider(id, provider)),
    { dispose: stop },
  );
}

module.exports = { activate, inventory, inventoryHtml, cpuPct, memPct, parseWorktrees, parseListeners, parseCwds, ownerOf, prSummary, diskUsage, bars, page };
