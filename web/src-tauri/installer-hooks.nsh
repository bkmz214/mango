; installer-hooks.nsh — что доделать установщику сверх того, что умеет Tauri.
;
; Проблема, которую решаем: страница удаления показывает галку «Delete the
; application data», и Tauri по ней чистит $LOCALAPPDATA\com.bkmz214.mangomusic
; и $APPDATA\com.bkmz214.mangomusic. Но профиль — каталог, история, вкус,
; настройки, векторы — лежит не там: приложение пишет его в
; %LOCALAPPDATA%\MangoMusic\data (см. data_dir() в src/lib.rs).
;
; В итоге человек ставит галку, ожидая, что его история исчезнет, а исчезает
; кэш браузера. Профиль остаётся на диске навсегда, и удалить его из
; установщика нечем.
;
; Хук читает тот же $DeleteAppDataCheckboxState, что и встроенная ветка, —
; поэтому вопрос человеку задаётся один раз, а не два.

!macro NSIS_HOOK_POSTUNINSTALL
  ; Только по галке и только при настоящем удалении: при обновлении
  ; ($UpdateMode = 1) данные обязаны выжить, иначе апдейт стирает профиль.
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    ; Профиль: каталог, история прослушиваний, вкус, векторы, конфиг
    ; Navidrome, скачанный комплект (bin/, runtime/) и откатная библиотека
    ; (MangoMusic/library — туда уходит defaultLibrary(), если ~/Music
    ; создать не удалось; она внутри этой же папки).
    RMDir /r "$LOCALAPPDATA\MangoMusic"
  ${EndIf}
!macroend
