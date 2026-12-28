; 설치할 때 남는 설치 파일 사본(115MB)도 제거할 때 지운다.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    RMDir /r "$LOCALAPPDATA\shh-updater"
  ${endif}
!macroend
