# VimInputReset

한글로 입력하던 Vim 사용자도 노멀 모드로 돌아가자마자 명령 키를 쓸 수 있게 합니다. `Control+[`를 누르면 현재 활성 앱에 `Esc`를 보내고 macOS 입력 소스를 **영어 ABC**로 바꿉니다. `[`는 입력 소스에 상관없이 US QWERTY 배열의 물리 키 위치를 사용합니다. 물리적인 `Esc` 키를 눌렀을 때는 입력 소스를 바꾸지 않습니다.

다른 창에 포커스하면 입력 소스가 영어 ABC로 전환됩니다. 같은 앱 안에서 창을 바꾸는 경우에도 적용됩니다.

## 설치

1. macOS 입력 소스에 영어 ABC를 등록합니다. 창 포커스 감지에는 Hammerspoon 2의 손쉬운 사용 권한이, `Control+[`에는 키보드 이벤트 전송 권한이 필요합니다.
2. `VimInputReset.spoon2`를 더블클릭해 Hammerspoon 2로 설치합니다. 직접 복사할 때는 설정 폴더 아래 `Spoons/VimInputReset/`에 넣습니다.
3. Hammerspoon 2 설정의 `init.js`에 아래 줄을 추가한 뒤 **Reload Config**를 선택합니다.

   ```js
   hs.spoons.load("VimInputReset").start();
   ```
