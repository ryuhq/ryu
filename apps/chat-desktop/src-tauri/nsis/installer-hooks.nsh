; Tauri NSIS hooks of the Ryu chat app's setup.
;
; Tauri's NSIS template leaves CompanyName out of the version resource, so
; setup.exe and uninstall.exe showed no publisher in Properties > Details.
VIAddVersionKey /LANG=1033 "CompanyName" "A Major Pte. Ltd."

; The template sets only the setup's icon (bundle.windows.nsis.installerIcon);
; without this, uninstall.exe keeps the stock NSIS icon.
!ifndef MUI_UNICON
  !define MUI_UNICON "${__FILEDIR__}\..\icons\icon.ico"
!endif
