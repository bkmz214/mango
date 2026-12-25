@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "VSROOT="
for /f "usebackq delims=" %%V in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSROOT=%%V"
if not defined VSROOT exit /b 1
call "%VSROOT%\VC\Auxiliary\Build\vcvars32.bat" >nul || exit /b 1
if not exist ..\target\mango-theme mkdir ..\target\mango-theme
pushd ..\target\mango-theme || exit /b 1
set "TEMP=%CD%"
set "TMP=%CD%"
cl /nologo /O1 /MT /LD /W3 /utf-8 ..\..\installer\theme.c user32.lib gdi32.lib comctl32.lib /link /out:MangoTheme.dll /incremental:no || exit /b 1
popd
popd
