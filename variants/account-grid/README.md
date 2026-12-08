# 계정 2열 그리드 버전 (0.2.3)

FD1~FD4를 2×2 칸으로 보여 주는 버전이다. 현재 쓰는 버전은 접이식 카드다.

되살리려면 이 폴더의 `extension.js`와 `test.js`를 상위 폴더에 덮어쓰고 다시 설치한다.

```sh
cd ~/.config/herdr/vscode-herdr-dash
cp variants/account-grid/extension.js variants/account-grid/test.js .
node test.js
npx @vscode/vsce package --allow-missing-repository --skip-license --no-dependencies -o herdr-dash.vsix
code --install-extension herdr-dash.vsix --force
```

`preview.png`는 접이식(위)과 그리드(가운데·아래)를 비교한 시안이다.
