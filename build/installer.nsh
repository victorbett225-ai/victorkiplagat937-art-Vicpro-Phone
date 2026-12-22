; Per-user shortcuts are created by the installer, not by the app process.
; This guarantees the Start Menu and Desktop entries exist even if app startup fails.

!macro customInstall
  SetShellVarContext current
  CreateDirectory "$SMPROGRAMS\VicPro Phone"
  CreateShortCut "$DESKTOP\VicPro Phone.lnk" "$INSTDIR\VicPro Phone.exe" "" "$INSTDIR\VicPro Phone.exe" 0 SW_SHOWNORMAL "" "Open VicPro Phone"
  CreateShortCut "$SMPROGRAMS\VicPro Phone\VicPro Phone.lnk" "$INSTDIR\VicPro Phone.exe" "" "$INSTDIR\VicPro Phone.exe" 0 SW_SHOWNORMAL "" "Open VicPro Phone"
  ; Launch only after all application files and shortcuts have been installed.
  ExecShell "" "$INSTDIR\VicPro Phone.exe"
!macroend

!macro customUnInstall
  SetShellVarContext current
  Delete "$DESKTOP\VicPro Phone.lnk"
  Delete "$SMPROGRAMS\VicPro Phone\VicPro Phone.lnk"
  RMDir "$SMPROGRAMS\VicPro Phone"
!macroend
