; Installer art for the Ryu Island setup wizard and uninstaller, included from
; installer-languages.nsh (electron-builder's nsis.include). electron-builder
; passes nsis.installerSidebar (the 164x314 finish page and uninstaller
; welcome and finish sidebar) and nsis.installerHeader (the 150x57 banner on
; the other pages) as the 1x bitmaps. MUI stretches each one to its control,
; so at 125%, 150% and 200% display scale the 1x art would come out blocky:
; the GUI init below swaps in the copy drawn at the window's scale.
; scripts/installer-art/render.mjs draws every bitmap from the .svg next to it.
;
; electron-builder compiles the installer and the uninstaller in separate
; makensis runs (BUILD_UNINSTALLER) and treats warnings as errors, so each
; run defines only the function it calls. Only the UI runs .onGUIInit, so
; silent installs skip it. On Windows before 10 1607 there is no
; GetDpiForWindow, the call yields no number and the 1x art stays.

!define RYU_ART_DIR "${__FILEDIR__}"

; The header is reloaded into control 1046 (MUI's header image) at the
; control's size. SetBrandingImage cannot be used here: this file is included
; before MUI picks its header UI, and makensis checks SetBrandingImage against
; the UI chosen at that point ("no branding image found in chosen UI").
!macro RYU_ART_SWAP SCALE
  File "/oname=$PLUGINSDIR\modern-wizard.bmp" "${RYU_ART_DIR}\installer-sidebar${SCALE}.bmp"
  File "/oname=$PLUGINSDIR\modern-header.bmp" "${RYU_ART_DIR}\installer-header${SCALE}.bmp"
  Push $1
  Push $2
  Push $3
  Push $4
  GetDlgItem $1 $HWNDPARENT 1046
  System::Call "*(i, i, i, i) p .r3"
  System::Call "user32::GetClientRect(p r1, p r3)"
  System::Call "*$3(i, i, i .r2, i .r4)"
  System::Free $3
  ; IMAGE_BITMAP 0, LR_LOADFROMFILE 0x10; STM_SETIMAGE 0x172.
  System::Call "user32::LoadImageW(p 0, w '$PLUGINSDIR\modern-header.bmp', i 0, i r2, i r4, i 0x10) p .r3"
  SendMessage $1 0x172 0 $3
  Pop $4
  Pop $3
  Pop $2
  Pop $1
!macroend

; 96 dpi is 100%; halfway points pick the nearest drawn scale.
!macro RYU_ART_FOR_SCALE
  Push $0
  System::Call "user32::GetDpiForWindow(p $HWNDPARENT) i .r0"
  IntCmp $0 168 ryu_art200 0 ryu_art200
  IntCmp $0 132 ryu_art150 0 ryu_art150
  IntCmp $0 108 ryu_art125 0 ryu_art125
  Goto ryu_art_done
  ryu_art200:
    !insertmacro RYU_ART_SWAP "-200"
    Goto ryu_art_done
  ryu_art150:
    !insertmacro RYU_ART_SWAP "-150"
    Goto ryu_art_done
  ryu_art125:
    !insertmacro RYU_ART_SWAP "-125"
  ryu_art_done:
  Pop $0
!macroend

; MUI reads these when it builds .onGUIInit, so they are set here, before
; electron-builder's pages. The functions they name come later.
!ifndef BUILD_UNINSTALLER
  !define MUI_CUSTOMFUNCTION_GUIINIT RyuInstallerArtForScale
!else
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.RyuInstallerArtForScale
!endif

; Inserted from customHeader (installer-languages.nsh), not here. This file
; is read before the !addplugindir line electron-builder writes for its own
; plugins, and a function body compiles its System::Call at once: makensis
; then took System from its default folder and stopped at electron-builder's
; own System::Call ("Plugin command System::Call conflicts with a plugin in
; another directory"). customHeader comes after electron-builder's includes.
!macro RYU_ART_FUNCTIONS
  !ifndef BUILD_UNINSTALLER
    Function RyuInstallerArtForScale
      !insertmacro RYU_ART_FOR_SCALE
    FunctionEnd
  !else
    Function un.RyuInstallerArtForScale
      !insertmacro RYU_ART_FOR_SCALE
    FunctionEnd
  !endif
!macroend
