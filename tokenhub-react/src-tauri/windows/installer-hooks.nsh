; Installer hooks: people updating from the 1.13.x WPF build get it removed while installing.
; Only the program itself is touched — keys, settings and memory live in %APPDATA%\TokenHub
; and are never deleted, so an update keeps everything the user has.
;
; The service needs elevation and is left to the app: it asks once, with an explanation.

!macro NSIS_HOOK_PREINSTALL
  RMDir /r "$LOCALAPPDATA\Programs\TokenHub"
  Delete "$APPDATA\Microsoft\Windows\Start Menu\Programs\TokenHub.lnk"
  Delete "$DESKTOP\TokenHub.lnk"
  nsExec::ExecToLog 'sc.exe delete TokenHubPool'
!macroend
