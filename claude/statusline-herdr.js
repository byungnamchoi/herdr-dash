#!/usr/bin/env node
// Claude Code 상태줄: 컨텍스트 사용률을 하단에 찍고, herdr 분할창이면 사이드바 토큰(ctx)으로도 보고한다
const { execFile } = require("child_process");

let raw = "";
process.stdin
  .on("data", (chunk) => (raw += chunk))
  .on("end", () => {
    let input = {};
    try {
      input = JSON.parse(raw);
    } catch {}
    const model = (input.model && input.model.display_name) || "";
    const used = input.context_window && input.context_window.used_percentage;
    if (used == null) return console.log(model);
    const ctx = `ctx ${Math.round(used)}%`;
    console.log([model, ctx].filter(Boolean).join(" · "));
    const pane = process.env.HERDR_PANE_ID;
    if (!pane) return;
    const args = ["pane", "report-metadata", pane, "--source", "claude-statusline", "--token", `ctx=${ctx}`];
    execFile(process.env.HERDR_BIN_PATH || "herdr", args, { timeout: 3000 }, () => {});
  });
