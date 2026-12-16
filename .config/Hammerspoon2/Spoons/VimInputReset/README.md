# VimInputReset

한글로 입력하던 Vim 사용자도 노멀 모드로 돌아가자마자 명령 키를 쓸 수 있게 합니다. `Control+[`를 누르면 현재 활성 앱에 `Esc`를 보내고 macOS 입력 소스를 **영어 ABC**로 바꿉니다. `[`는 입력 소스에 상관없이 US QWERTY 배열의 물리 키 위치를 사용합니다. 물리적인 `Esc` 키를 눌렀을 때는 입력 소스를 바꾸지 않습니다.

## 설치

1. macOS 입력 소스에 영어 ABC가 등록되어 있고, Hammerspoon 2에 키보드 이벤트 전송 권한이 있는지 확인합니다.
2. `VimInputReset.spoon2`를 더블클릭해 Hammerspoon 2로 설치합니다. 직접 복사할 때는 설정 폴더 아래 `Spoons/VimInputReset/`에 넣습니다.
3. Hammerspoon 2 설정의 `init.js`에 아래 줄을 추가한 뒤 **Reload Config**를 선택합니다.

   ```js
   hs.spoons.load("VimInputReset").start();
   ```
