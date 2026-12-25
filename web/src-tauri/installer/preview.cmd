@echo off
setlocal
pushd "%~dp0" || exit /b 1
rem NSIS runs at the integrity level inherited from the build directory.
if not exist "..\target" mkdir "..\target" || exit /b 1
set "TEMP=%CD%\..\target\preview-temp-%RANDOM%-%RANDOM%"
mkdir "%TEMP%" || exit /b 1
set "TMP=%TEMP%"
"%LOCALAPPDATA%\tauri\NSIS\makensis.exe" /V2 /INPUTCHARSET UTF8 "/DPREVIEW_DIR=%TEMP%" preview.nsi
if errorlevel 1 goto done
"%TEMP%\mango-preview.exe" %*
:done
set "result=%errorlevel%"
if exist "%TEMP%\mango-preview.exe" del "%TEMP%\mango-preview.exe"
rmdir "%TEMP%"
popd
exit /b %result%
