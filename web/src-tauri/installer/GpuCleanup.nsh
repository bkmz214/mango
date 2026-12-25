; Tauri loads the hook before its variables and stock uninstall confirmation.
; This page only records consent. Cancel/Back must never launch cleanup.
!include TextFunc.nsh
Var MangoRemoveGpu
Var MangoGpuBox
Var MangoGpuSize
UninstPage custom un.MangoGpuShow un.MangoGpuLeave

Function un.MangoGpuShow
  StrCpy $MangoRemoveGpu 0
  IfSilent mango_gpu_skip
  ; A maintenance install launches the old uninstall.exe with _?=$INSTDIR,
  ; even without /UPDATE. Only a standalone uninstall runs from a temp copy.
  StrCmp $EXEDIR $INSTDIR mango_gpu_skip
  ${GetOptions} $CMDLINE "/P" $0
  IfErrors +2
  Abort
  ${GetOptions} $CMDLINE "/UPDATE" $0
  IfErrors +2
  Abort
  ClearErrors
  IfFileExists "$INSTDIR\mango-hub.exe" 0 mango_gpu_skip
  nsExec::ExecToStack /TIMEOUT=15000 '"$INSTDIR\mango-hub.exe" --gpu-cleanup-size'
  Pop $0
  Pop $1
  StrCmp $0 "0" 0 mango_gpu_skip
  ; Reject empty, zero, malformed and overflowing values from the helper.
  ${TrimNewLines} $1 $1
  IntFmt $MangoGpuSize "%d" $1
  StrCmp $MangoGpuSize $1 0 mango_gpu_skip
  IntCmp $MangoGpuSize 0 mango_gpu_skip mango_gpu_skip 0
  !insertmacro MUI_HEADER_TEXT "$(mangoGpuTitle)" "$(mangoGpuSubtitle)"
  nsDialogs::Create 1018
  Pop $0
  StrCmp $0 error mango_gpu_skip
  SetCtlColors $0 FFF9F2 101014
  ${NSD_CreateCheckbox} 0 8u 100% 26u "$(mangoGpuDelete)"
  Pop $MangoGpuBox
  SetCtlColors $MangoGpuBox FFF9F2 101014
  ${NSD_CreateLabel} 0 40u 100% 58u "$(mangoGpuHint)"
  Pop $0
  SetCtlColors $0 B6B1C2 101014
  nsDialogs::Show
  Return
  mango_gpu_skip:
  Abort
FunctionEnd

Function un.MangoGpuLeave
  ${NSD_GetState} $MangoGpuBox $MangoRemoveGpu
FunctionEnd

!macro MangoCleanupGpu
  ${IfNot} ${Silent}
  ${AndIf} $PassiveMode <> 1
  ${AndIf} $UpdateMode <> 1
  ${AndIf} $EXEDIR != $INSTDIR
  ${AndIf} $MangoRemoveGpu == "1"
    ; Tauri normally closes Mango *after* PREUNINSTALL. Close it first so a
    ; cancelled shutdown cannot remove anything and the GPU files are unlocked.
    !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    nsExec::Exec '"$INSTDIR\mango-hub.exe" --gpu-cleanup-remove'
    Pop $0
    ${If} $0 != "0"
      MessageBox MB_ICONEXCLAMATION|MB_OK "$(mangoGpuFailed)"
    ${EndIf}
  ${EndIf}
!macroend
