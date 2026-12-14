; Installer hooks: people updating from the 1.13.x WPF build get it removed while installing.
; Only the program itself is touched — keys, settings and memory live in %APPDATA%\TokenHub
; and are never deleted, so an update keeps everything the user has.
;
; The service needs elevation and is left to the app: it asks once, with an explanation.
; The old app itself often starts this installer, so we must NOT force-kill it immediately
; (that kills the installer too). Instead we post WM_CLOSE and wait — the old app exits
; gracefully after launching us.

!macro NSIS_HOOK_PREINSTALL
  ; Ask the old app to close (WM_CLOSE). If it launched us, it will exit on its own.
  nsExec::ExecToLog 'powershell -NoProfile -Command "Get-Process -Name TokenHub | Where-Object { $_.MainWindowHandle } | ForEach-Object { $_.CloseMainWindow() }"'
  Sleep 1500
  ; If it's still alive (no window / not our parent), force it.
  nsExec::ExecToLog 'taskkill /f /im TokenHub.exe'
  Sleep 500
  RMDir /r "$LOCALAPPDATA\Programs\TokenHub"
  Delete "$APPDATA\Microsoft\Windows\Start Menu\Programs\TokenHub.lnk"
  Delete "$DESKTOP\TokenHub.lnk"
  nsExec::ExecToLog 'sc.exe delete TokenHubPool'
!macroend
