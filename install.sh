#!/bin/sh
# herdr-dash 설치: VS Code 확장, Claude Code 상태줄, herdr 사이드바 설정을 이 맥에 적용한다. 여러 번 실행해도 같은 상태로 수렴한다.
set -eu
cd "$(dirname "$0")"
REPO=$(pwd)

missing=""
for cmd in node npx code; do
  command -v "$cmd" >/dev/null 2>&1 || missing="$missing $cmd"
done
if [ -n "$missing" ]; then
  echo "설치를 계속할 수 없습니다. 먼저 필요한 명령:$missing" >&2
  exit 1
fi
for cmd in herdr gh cswap; do
  command -v "$cmd" >/dev/null 2>&1 || echo "경고: $cmd 가 없습니다. 패널의 해당 칸이 '데이터 없음'으로 나옵니다."
done

echo "1/4 자체 검사"
node test.js

echo "2/4 VS Code 확장 설치"
npx --yes @vscode/vsce package --allow-missing-repository --skip-license --no-dependencies -o herdr-dash.vsix >/dev/null
code --install-extension herdr-dash.vsix --force >/dev/null
code --list-extensions --show-versions | grep herdr-dash

echo "3/4 Claude Code 상태줄"
mkdir -p "$HOME/.claude"
ln -sf "$REPO/claude/statusline-herdr.js" "$HOME/.claude/statusline-herdr.js"
node - "$HOME/.claude/settings.json" <<'NODE'
const fs = require("fs");
const file = process.argv[2];
const want = "node ~/.claude/statusline-herdr.js";
const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
const have = settings.statusLine && settings.statusLine.command;
if (have === want) console.log("  이미 설정됨");
else if (have) console.log(`  경고: 다른 상태줄이 이미 있어 건드리지 않았습니다 (${have})`);
else {
  settings.statusLine = { type: "command", command: want };
  fs.writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
  console.log("  statusLine 추가");
}
NODE

echo "4/4 herdr 사이드바"
CONF="$HOME/.config/herdr/config.toml"
mkdir -p "$(dirname "$CONF")"
touch "$CONF"
if grep -q '^\[ui\.sidebar\.agents\]' "$CONF"; then
  echo "  이미 설정됨"
else
  cat herdr/sidebar.toml >>"$CONF"
  echo "  [ui.sidebar.agents] 추가"
fi
if command -v herdr >/dev/null 2>&1; then
  herdr config check >/dev/null && echo "  설정 검사 통과"
  herdr server reload-config >/dev/null 2>&1 || true
fi

cat <<'DONE'

끝났습니다. 남은 수동 작업:
  - VS Code: Cmd+Shift+P → "Developer: Reload Window"
  - 계정: cswap login --email <주소> --alias fd1 (계정마다 반복)
  - 이미 떠 있는 Claude Code 세션은 다시 시작해야 상태줄이 적용됩니다
DONE
