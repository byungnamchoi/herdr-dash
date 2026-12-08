const assert = require("assert");
const { tailnetHost, remoteCard, sessionArgs, inventory, inventoryHtml, cpuPct, memPct, parseWorktrees, parseListeners, parseCwds, ownerOf, prSummary, diskUsage, bars, page } = require("./extension.js");

assert.strictEqual(cpuPct({ idle: 100, total: 200 }, { idle: 175, total: 300 }), 25);
assert.strictEqual(cpuPct({ idle: 1, total: 2 }, { idle: 1, total: 2 }), null);

const vmStat = `Mach Virtual Memory Statistics: (page size of 100 bytes)
Pages wired down:      20.
Pages purgeable:       10.
Anonymous pages:       50.
Pages occupied by compressor:  15.`;
assert.strictEqual(memPct(vmStat, 10000), 75);
assert.strictEqual(memPct("garbage", 10000), null);
const wts = parseWorktrees("worktree /r\nHEAD x\nbranch refs/heads/main\n\nworktree /r/.worktrees/a\nHEAD y\nbranch refs/heads/fix/a\n\nworktree /r/.worktrees/d\nHEAD z\ndetached\n");
assert.deepStrictEqual(wts.map((w) => w.branch), ["main", "fix/a", "(detached)"]);
assert.strictEqual(ownerOf("/r/.worktrees/a/src", wts).branch, "fix/a");
assert.strictEqual(ownerOf("/r/src", wts).branch, "main");
assert.strictEqual(ownerOf("/elsewhere", wts), undefined);
assert.deepStrictEqual(parseListeners("p10\ncnode\nf20\nn*:4321\nf21\nn[::1]:4321\np11\ncControlCe\nn*:7000\np12\ncnode\nn127.0.0.1:4322\n"), [
  { pid: "10", port: 4321 },
  { pid: "12", port: 4322 },
]);
assert.deepStrictEqual(sessionArgs("/d/my proj.v2", []), ["--session", "my-proj-v2"]);
assert.deepStrictEqual(sessionArgs(undefined, []), []);
const sess = [{ name: "default", default: true, cwds: ["/d/a/src", "/d/ab"] }, { name: "x", default: false, cwds: ["/d/c"] }];
assert.deepStrictEqual(sessionArgs("/d/a", sess), []);
assert.deepStrictEqual(sessionArgs("/d/c", sess), ["--session", "x"]);
assert.deepStrictEqual(sessionArgs("/d/b", sess), ["--session", "b"]);
assert.deepStrictEqual(sessionArgs("/d/c", [...sess, { name: "c", default: false, cwds: ["/d/c"] }]), ["--session", "c"]);
assert.deepStrictEqual(parseCwds("p10\nfcwd\nn/r/.worktrees/a\np12\nfcwd\nn/r\n"), { 10: "/r/.worktrees/a", 12: "/r" });
assert.strictEqual(prSummary({ statusCheckRollup: [{ conclusion: "SUCCESS" }, { conclusion: "FAILURE" }], reviewDecision: "APPROVED", comments: [1], reviews: [1, 2] }).text, "CI 실패 1 · 승인 · 코멘트 3");
assert.strictEqual(prSummary({ statusCheckRollup: [{ status: "IN_PROGRESS" }, { conclusion: "SUCCESS" }] }).text, "CI 진행 중");
assert.strictEqual(prSummary({ statusCheckRollup: [{ state: "SUCCESS" }, { conclusion: "SKIPPED" }] }).text, "CI 통과");
assert.strictEqual(prSummary({}).text, "CI 없음");

const acctUsage = (fable, week) => ({
  sevenDay: { pct: week, countdown: "6d 19h" },
  scoped: [{ name: "Fable", pct: fable, countdown: "2d 1h" }],
});
const html = bars({
  accounts: [
    { number: 1, alias: "FD1", email: "a@b.c", active: true, usage: acctUsage(4, 61) },
    { number: 2, email: "<x>@b.c", active: false, usage: acctUsage(33, 90) },
  ],
  cpu: 25,
  mem: 75,
  disk: { pct: 40.4, freeGb: 300 },
  agents: [
    { agent_status: "working", terminal_title_stripped: "캐러셀 <b>", tokens: { ctx: "ctx 42%" } },
    { agent_status: "blocked", terminal_title_stripped: "질문" },
  ],
  worktrees: [
    { path: "/r", branch: "main", current: true, changed: 0, ports: [] },
    { path: "/r/.worktrees/a b", branch: "fix/<a>", current: false, changed: 2, ports: [4321, 4322] },
  ],
  pr: { number: 12, url: "https://example.com/pr/12", statusCheckRollup: [{ conclusion: "FAILURE" }] },
});
for (const part of ["width:4%", "width:61%", "width:33%", "width:90%", 'stroke-dasharray="25 100"', 'stroke-dasharray="75 100"', 'aria-label="메모리 75%"', 'aria-label="디스크 40%"', "300G 남음"]) assert.ok(html.includes(part), part);
assert.ok(html.includes('<details class="card fold on" data-fold="1" open>\n<summary><span class="tag">FD1</span><em>사용 중</em>') && html.includes('<details class="card fold" data-fold="2">') && html.includes("Fable 33% · 7일 90%") && html.includes("Account-2") && html.includes("2d 1h 뒤 리셋"));
assert.ok(html.includes("&lt;x&gt;@b.c") && html.includes("캐러셀 &lt;b&gt;") && !html.includes("<x>"));
assert.ok(html.includes("<i>ctx 42%</i>작업 중") && html.split("<i>ctx").length === 2);
assert.ok(html.includes('class="attn"') && html.includes("입력 필요") && html.includes('<details class="card fold" data-fold="agents" open><summary>에이전트<span class="count">2</span>') && html.indexOf('class="card sys"') < html.indexOf("<details") && !html.includes('data-fold="sys"'));
assert.ok(html.includes('data-fold="wt" open><summary>워크트리<span class="count">2</span>'));
assert.ok(html.includes('<li class="cur"><a class="warn" href="command:herdrDash.openFolder?%5B%22%2Fr%22%5D"') && html.includes("⚠ main</a><b><i>현재</i></b>"));
assert.ok(html.includes("%2Fr%2F.worktrees%2Fa%20b") && html.includes("fix/&lt;a&gt;</a><b><i>변경 2</i>") && html.includes('<a class="port" href="http://localhost:4322/">:4322</a>'));
assert.ok(html.includes('<p class="row bad"><a href="https://example.com/pr/12">PR #12</a><span>CI 실패 1</span></p>'));
assert.ok(!bars({ worktrees: [{ path: "/r", branch: "feat/x" }] }).includes("warn") && !bars({}).includes("data-fold=\"wt\""));
assert.ok(bars({}).includes('aria-label="CPU 데이터 없음"') && !bars({}).includes("stroke-dasharray"));
assert.ok(bars({ cpu: 91, mem: 50 }).includes("var(--bar-red)") && bars({ cpu: 91, mem: 50 }).includes("var(--bar-yellow)"));
assert.ok(page(html, "n0").includes("command:herdrDash.open") && page(html, "n0").includes("nonce-n0"));

const fs = require("fs");
const os = require("os");
const path = require("path");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "herdr-dash-"));
const cwd = path.join(home, "proj");
const put = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
};
const plug = path.join(home, "cache/plug");
put(path.join(home, ".claude.json"), { mcpServers: { figma: {} }, projects: { [cwd]: { mcpServers: { playwright: {} } } } });
put(path.join(cwd, ".mcp.json"), { mcpServers: { "figma-desktop": {} } });
put(path.join(home, ".claude/settings.json"), { enabledPlugins: { "plug@mk": true, "off@mk": true } });
put(path.join(cwd, ".claude/settings.json"), { enabledPlugins: { "off@mk": false, "ghost@mk": true } });
put(path.join(home, ".claude/plugins/installed_plugins.json"), { plugins: { "plug@mk": [{ scope: "user", installPath: plug }] } });
put(path.join(plug, ".mcp.json"), { playwright: {}, ctx: {} });
put(path.join(plug, "skills/b/SKILL.md"), "x");
put(path.join(plug, "skills/not-a-skill/README.md"), "x");
put(path.join(cwd, ".claude/skills/a/SKILL.md"), "x");
const inv = inventory(home, cwd);
assert.deepStrictEqual(inv.mcp, [
  { name: "figma", source: "사용자" },
  { name: "playwright", source: "프로젝트" },
  { name: "figma-desktop", source: ".mcp.json" },
  { name: "ctx", source: "plug" },
]);
assert.deepStrictEqual(inv.skills, [{ source: "프로젝트", names: ["a"] }, { source: "plug", names: ["b"] }]);
assert.deepStrictEqual(inv.plugins, ["ghost", "plug"]);
const invHtml = inventoryHtml(inv);
assert.ok(invHtml.includes('data-fold="config" open>') && invHtml.includes("MCP 4") && invHtml.includes("스킬 2") && invHtml.includes("플러그인 2"));
assert.strictEqual(inventoryHtml(null), "");
assert.deepStrictEqual(inventory(path.join(home, "none"), cwd).plugins, ["ghost"]);
const saved = page("", "n0", { 2: true, 1: false, sys: false, "</script>": true, 3: "x" });
assert.ok(saved.includes('const toggled = {"1":false,"2":true,"sys":false};'));
assert.ok(page("", "n0").includes("const toggled = {};"));
assert.deepStrictEqual(diskUsage({ blocks: 1000, bavail: 250, bsize: 2 ** 30 }), { pct: 75, freeGb: 250 });
assert.strictEqual(diskUsage(null), null);
assert.strictEqual(tailnetHost(null), null);
assert.strictEqual(tailnetHost({ BackendState: "Stopped" }), "");
assert.strictEqual(tailnetHost({ BackendState: "Running", Self: { DNSName: "mac.tail1.ts.net.", TailscaleIPs: ["100.1.2.3"] } }), "mac.tail1.ts.net");
assert.strictEqual(tailnetHost({ BackendState: "Running", Self: { DNSName: "", TailscaleIPs: ["100.1.2.3"] } }), "100.1.2.3");
assert.strictEqual(remoteCard(null), "");
const ready = remoteCard({ user: "me", host: "mac.tail1.ts.net", ssh: true }, ["--session", "x"]);
assert.ok(ready.includes("<code>herdr --remote me@mac.tail1.ts.net --session x</code>"));
assert.ok(ready.includes('href="command:herdrDash.copyRemote"'));
// SSH가 꺼졌거나 Tailscale이 없으면 쓸 수 없는 명령을 보여 주지 않는다
const noSsh = remoteCard({ user: "me", host: "mac.tail1.ts.net", ssh: false }, []);
assert.ok(noSsh.includes("꺼짐") && !noSsh.includes("<code>"));
const noTail = remoteCard({ user: "me", host: null, ssh: true }, []);
assert.ok(noTail.includes("미설치") && !noTail.includes("<code>"));
assert.ok(remoteCard({ user: "me", host: "", ssh: true }, []).includes("연결 안 됨"));
assert.ok(remoteCard({ user: "me", host: "<b>", ssh: true }, []).includes("me@&lt;b&gt;"));
console.log("ok");
