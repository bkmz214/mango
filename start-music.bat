@echo off
chcp 65001 >nul
rem Mango Music: Navidrome 0.63.2 + хаб + приложение.
rem Navidrome запускается из нейтральной папки: из Desktop он не может открыть базу (SQLite: cannot open database file).
set "ROOT=%~dp0"
set "RT=%LOCALAPPDATA%\MangoMusic\runtime"
if not exist "%RT%" mkdir "%RT%"
if not exist "%RT%\navidrome.exe" copy /y "%ROOT%navidrome.exe" "%RT%\navidrome.exe" >nul
echo Mango Music: сервер на http://localhost:4533
start "Mango Navidrome" /min /d "%RT%" "%RT%\navidrome.exe" --configfile "%ROOT%navidrome.toml"
timeout /t 4 >nul
if not exist "%ROOT%tools\hub-server.mjs" goto skiphub
start "Mango Hub" /min /d "%ROOT%" cmd /c node tools\hub-server.mjs
:skiphub
timeout /t 2 >nul
start "" "%ROOT%MangoMusic.exe"
exit /b 0
