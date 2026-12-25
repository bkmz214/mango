; Use Tauri's stock pages and upgrade flow, including the existing safe cleanup hooks.
!include "${__FILEDIR__}\..\installer-hooks.nsh"
!ifndef PREVIEW_DIR
  !include "${__FILEDIR__}\GpuCleanup.nsh"
!else
  Var MangoGpuSize
!endif
!define MUI_BGCOLOR "101014"
!define MUI_TEXTCOLOR "FFF9F2"
!define MUI_INSTFILESPAGE_COLORS "D6C8FF 19181F"
!define MUI_HEADERIMAGE_RIGHT
!define MUI_WELCOMEFINISHPAGE_BITMAP_STRETCH AspectFitHeight
; Native themed checkboxes otherwise ignore MUI_TEXTCOLOR on dark pages.
!define MUI_FORCECLASSICCONTROLS
!define MUI_CUSTOMFUNCTION_GUIINIT MangoThemeInit
!define MUI_CUSTOMFUNCTION_UNGUIINIT un.MangoThemeInit
!system 'call "${__FILEDIR__}\theme.cmd"' = 0
!addplugindir /x86-unicode "${__FILEDIR__}\..\target\mango-theme"
!macro MangoStyle prefix
Function ${prefix}MangoThemeInit
  SetCtlColors $HWNDPARENT FFF9F2 101014
  Push $0
  GetDlgItem $0 $HWNDPARENT 1028
  SetCtlColors $0 101014 101014
  GetDlgItem $0 $HWNDPARENT 1256
  SetCtlColors $0 B6B1C2 101014
  Pop $0
  MangoTheme::Apply /NOUNLOAD
FunctionEnd
!macroend
!insertmacro MangoStyle ""
!insertmacro MangoStyle "un."
; MUI reserves two lines. Align the single-line title to the bottom of that slot.
!define MUI_WELCOMEPAGE_TITLE "$\r$\nMango Music"
!define MUI_WELCOMEPAGE_TEXT "$(mangoWelcome)"
!define MUI_DIRECTORYPAGE_TEXT_TOP "$(mangoDirectory)"
!define MUI_FINISHPAGE_TITLE "$(mangoReady)"
!define MUI_FINISHPAGE_TEXT "$(mangoFinish)"
!define MUI_UNCONFIRMPAGE_TEXT_TOP "$(mangoUninstall)"

; Only the interactive welcome page may suggest a different default.
; Never relocate a previous installation or override an explicit /D= path.
!define MUI_PAGE_CUSTOMFUNCTION_SHOW MangoWelcomeShow
Function MangoWelcomeShow
  Push $0
  ShowWindow $mui.Line.FullWindow ${SW_HIDE}
  ${If} $INSTDIR == "$LOCALAPPDATA\Mango Music"
    ReadRegStr $0 SHCTX "Software\bkmz214\Mango Music" ""
    ${If} $0 == ""
    ${AndIfNot} ${FileExists} "$INSTDIR\mango-music.exe"
      ${StrLoc} $0 "$CMDLINE" "/D=" ">"
      ${If} $0 == ""
        StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Mango Music"
      ${EndIf}
    ${EndIf}
  ${EndIf}
  Pop $0
FunctionEnd
