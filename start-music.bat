@echo off
chcp 65001 >nul
setlocal
rem Mango Music: служебный запуск из папки сборки, не установщик.
rem Для установки нужен Mango-Music_*_x64-setup.exe со страницы релизов.
set "ROOT=%~dp0"
if not exist "%ROOT%MangoMusic.exe" goto need_installer
if not exist "%ROOT%navidrome.exe" goto need_installer
if not exist "%ROOT%navidrome.toml" goto need_installer
rem Navidrome запускается из нейтральной папки: из Desktop он не может открыть базу (SQLite: cannot open database file).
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

:need_installer
echo.
echo Это служебный скрипт для папки сборки, а не установщик Mango Music.
echo Скачайте и запустите установщик Mango-Music_*_x64-setup.exe:
echo https://github.com/bkmz214/mango/releases/latest
echo Он сам установит приложение и все компоненты; окно cmd не открывается.
echo.
pause
exit /b 1
