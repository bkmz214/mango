; Standalone visual test: no installation, shortcuts or player launch.
Unicode true
ManifestDPIAware true
ManifestDPIAwareness PerMonitorV2
RequestExecutionLevel user
Name "Mango Music — Preview"
; Build and run through preview.cmd so the NSIS stub can write its temp files.
!ifndef PREVIEW_DIR
  !error "Run preview.cmd instead of compiling preview.nsi directly"
!endif
OutFile "${PREVIEW_DIR}\mango-preview.exe"
!include MUI2.nsh
!include StrFunc.nsh
${StrLoc}
!define VERSION "Preview"
!define PRODUCTNAME "Mango Music"
!define MANUFACTURER "bkmz214"
!include "Mango.nsh"
!define MUI_WELCOMEFINISHPAGE_BITMAP "vinyl-hd.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_BITMAP "wave-hd.bmp"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION NoAction
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "$(createDesktop)"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION NoAction
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "Russian"
!insertmacro MUI_LANGUAGE "English"
!include Russian.nsh
!include English.nsh
Function NoAction
FunctionEnd
Section
  DetailPrint "Preview"
SectionEnd
