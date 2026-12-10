# herdr-dash

herdr로 여러 Claude Code 에이전트를 돌릴 때 필요한 상태를 VS Code 사이드바 한 곳에 모아 보여 주는 개인용 로컬 확장이다. macOS 전용이다.

<img src="docs/preview.png" alt="herdr-dash 패널 미리보기: 시스템 도넛, 계정 카드, 워크트리, 에이전트, Claude 구성" width="320">

미리보기는 예시 데이터로 그린 화면이다.

## 보여 주는 것

- CPU·메모리·디스크 사용률 (도넛)
- `cswap` 계정별 Fable·7일 사용량 (접이식 카드, 여닫은 상태 저장)
- git 워크트리 목록: 브랜치, 변경 파일 수, 실행 중인 dev 서버 포트, 현재 브랜치의 PR 상태
- herdr 에이전트 목록: 분할창별 컨텍스트 사용률(`ctx`)과 상태
- 프로젝트에 설정된 MCP 서버·스킬·플러그인 목록
- 원격 접속 준비 상태: Tailscale 연결 여부, SSH 켜짐 여부, 다른 기기에서 붙는 명령

## 밖에서 접속하기 (Tailscale)

"원격 접속" 카드는 이 Mac에 다른 기기에서 붙을 수 있는지 보여 준다. 설치와 설정은 하지 않고 상태만 읽는다.

1. 이 Mac과 접속할 기기에 [Tailscale](https://tailscale.com/download)을 설치하고 같은 Tailscale 계정으로 로그인한다. Claude 계정과는 무관하다.
2. 이 Mac의 시스템 설정 > 일반 > 공유에서 "원격 로그인"을 켠다.
3. 두 줄이 모두 정상이면 카드에 `herdr --remote <사용자>@<tailnet 이름> --session <세션>` 명령이 나온다. "복사"를 눌러 접속할 기기의 터미널에 붙여 넣는다. 접속할 기기에도 `herdr`가 있어야 한다.
4. `herdr`를 설치할 수 없는 기기(휴대폰의 SSH 앱 등)에서는 `ssh <사용자>@<tailnet 이름>`으로 들어온 뒤 `herdr --session <세션>`을 실행한다.

세션 이름은 "herdr 열기" 버튼과 같은 규칙으로 고른다. SSH는 이 Mac의 22번 포트가 열려 있는지로 판단하므로, 포트를 바꿨다면 "꺼짐"으로 나온다. 상태는 1분마다 다시 읽는다.

## herdr 세션 고르기

"herdr 열기" 버튼과 에이전트 목록은 VS Code 창이 연 폴더에 맞는 herdr 세션을 쓴다.

- 실행 중인 세션 가운데 이 폴더 안에서 분할창을 돌리던 세션이 있으면 그 세션에 붙는다. 기본 세션에서 쓰던 프로젝트는 기본 세션으로 이어진다.
- 그런 세션이 없으면 폴더 이름으로 된 새 세션(`herdr --session <폴더 이름>`)을 연다. 한 번 열고 나면 다음부터는 그 세션을 잇는다.
- 폴더 없이 연 창은 기본 세션(`herdr`)에 붙는다.

새 세션 이름은 폴더 이름만 쓰므로, 경로가 달라도 폴더 이름이 같으면 한 세션을 함께 쓴다. 폴더 이름의 영문·숫자·`_`·`-` 밖 글자는 `-`로 바뀐다.

## 설치

```sh
git clone https://github.com/byungnamchoi/herdr-dash.git ~/.config/herdr/vscode-herdr-dash
~/.config/herdr/vscode-herdr-dash/install.sh
```

필요한 명령: `node`, `code`(VS Code 셸 명령), 그리고 `herdr`, `gh`, `cswap`. 뒤의 셋은 없으면 해당 칸만 "데이터 없음"으로 나온다.

`install.sh`가 하는 일:

1. 자체 검사(`node test.js`)
2. 확장을 패키징해 VS Code에 설치
3. `~/.claude/statusline-herdr.js`를 이 저장소 파일로 연결하고 `~/.claude/settings.json`에 `statusLine` 추가 (다른 상태줄이 이미 있으면 건드리지 않음)
4. `~/.config/herdr/config.toml`에 에이전트 줄 설정 추가 (이미 있으면 건너뜀)

여러 번 실행해도 결과는 같다.

## 고친 뒤 다시 설치

`package.json`의 `version`을 올리고 `./install.sh`를 다시 실행한 뒤 VS Code 창을 리로드한다.

## 구조

| 경로 | 내용 |
|---|---|
| `extension.js` | 확장 본체. 데이터 수집과 화면 그리기 |
| `test.js` | 자체 검사 (`node test.js`) |
| `claude/statusline-herdr.js` | Claude Code 상태줄. 컨텍스트 사용률을 herdr 분할창 토큰 `ctx`로 보고 |
| `herdr/sidebar.toml` | herdr 사이드바 에이전트 줄 설정 |
| `variants/account-grid/` | 계정을 2열 그리드로 보여 주는 보관본 |

## 고정 경로

`extension.js`는 `/opt/homebrew/bin/herdr`, `/opt/homebrew/bin/gh`, `~/.local/bin/cswap`, `/usr/sbin/lsof`, `/usr/bin/nc`를 직접 부른다. `tailscale`은 `/opt/homebrew/bin`, `/usr/local/bin`, `/Applications/Tailscale.app` 순으로 찾는다. 다른 위치에 설치했다면 파일 위쪽의 상수를 고친다.

## 라이선스

[MIT](LICENSE)
