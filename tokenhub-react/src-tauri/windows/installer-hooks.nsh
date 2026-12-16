; Installer hooks: people updating from the 1.13.x WPF build get it removed while installing.
; Only the program itself is touched — keys, settings and memory live in %APPDATA%\TokenHub
; and are never deleted, so an update keeps everything the user has.
;
; Two things this has to get right, both learned from a real install that silently did nothing:
;   1. The installer runs ``CheckIfAppIsRunning`` right after this hook and then copies the
;      executable. An app that is still shutting down makes the copy be skipped, silently and
;      with exit code 0, so we must wait until no TokenHub.exe exists any more.
;   2. The old 1.13.8 build starts this installer itself, so a graceful close comes first —
;      killing our own parent outright would take the installer down with it.
; ``$`` inside an NSIS string is a variable marker, hence the doubled ``$$`` below.

!macro NSIS_HOOK_PREINSTALL
  ; Ask whoever is running to close politely: window first, then any tray-only process.
  nsExec::ExecToLog 'powershell -NoProfile -Command "Get-Process -Name TokenHub -ErrorAction SilentlyContinue | ForEach-Object { $$_.CloseMainWindow() | Out-Null }"'
  Sleep 1500
  nsExec::ExecToLog 'taskkill /f /im TokenHub.exe'
  ; Wait for the exe to become writable, not just for the process to vanish: a handle that is
  ; still open (the dying process, an antivirus scan) makes the copy below fail without any
  ; error, and the old version stays on disk while the installer reports success. The script is
  ; base64 so no quoting can break it: it polls `Get-Process` and a read-write open for 15 s.
  nsExec::ExecToLog 'powershell -NoProfile -WindowStyle Hidden -EncodedCommand JABlAHgAZQAgAD0AIABKAG8AaQBuAC0AUABhAHQAaAAgACQAZQBuAHYAOgBMAE8AQwBBAEwAQQBQAFAARABBAFQAQQAgACcAVABvAGsAZQBuAEgAdQBiAFwAdABvAGsAZQBuAGgAdQBiAC4AZQB4AGUAJwAKAGYAbwByACAAKAAkAGkAIAA9ACAAMAA7ACAAJABpACAALQBsAHQAIAA2ADAAOwAgACQAaQArACsAKQAgAHsACgAgACAAaQBmACAAKAAtAG4AbwB0ACAAKABHAGUAdAAtAFAAcgBvAGMAZQBzAHMAIAAtAE4AYQBtAGUAIABUAG8AawBlAG4ASAB1AGIAIAAtAEUAcgByAG8AcgBBAGMAdABpAG8AbgAgAFMAaQBsAGUAbgB0AGwAeQBDAG8AbgB0AGkAbgB1AGUAKQApACAAewAKACAAIAAgACAAdAByAHkAIAB7ACAAJABmACAAPQAgAFsASQBPAC4ARgBpAGwAZQBdADoAOgBPAHAAZQBuACgAJABlAHgAZQAsACAAJwBPAHAAZQBuACcALAAgACcAUgBlAGEAZABXAHIAaQB0AGUAJwAsACAAJwBOAG8AbgBlACcAKQA7ACAAJABmAC4AQwBsAG8AcwBlACgAKQA7ACAAYgByAGUAYQBrACAAfQAgAGMAYQB0AGMAaAAgAHsAIAB9AAoAIAAgAH0ACgAgACAAUwB0AGEAcgB0AC0AUwBsAGUAZQBwACAALQBNAGkAbABsAGkAcwBlAGMAbwBuAGQAcwAgADIANQAwAAoAfQA='
  ; Only touch the old WPF shortcuts when the old WPF install is actually present: every
  ; current install recreates its own shortcuts, and deleting them on a machine without the
  ; legacy build would unexpectedly remove a shortcut the user chose to keep.
  IfFileExists "$LOCALAPPDATA\Programs\TokenHub\TokenHub.exe" 0 tokenhub_legacy_cleanup_done
  RMDir /r "$LOCALAPPDATA\Programs\TokenHub"
  Delete "$APPDATA\Microsoft\Windows\Start Menu\Programs\TokenHub.lnk"
  Delete "$DESKTOP\TokenHub.lnk"
  tokenhub_legacy_cleanup_done:
  ; The old pool service is harmless to delete when absent, so it is safe to always ask.
  nsExec::ExecToLog 'sc.exe delete TokenHubPool'
!macroend

; Windows keeps the icon it drew for a path until its cache is rebuilt, so an app updated in
; place often still shows the old logo in the taskbar and Start menu. `ie4uinit -show` refreshes
; the shell icon cache, and is cheap enough to run on every install.
!macro NSIS_HOOK_POSTINSTALL
  nsExec::ExecToLog 'ie4uinit.exe -show'
!macroend
