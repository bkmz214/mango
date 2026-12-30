; Capture the existing checkbox before Tauri recursively removes its data folders.
; Only our explicit list of profile files may be removed.
Var MangoRemoveProfile

!macro NSIS_HOOK_PREUNINSTALL
  StrCpy $MangoRemoveProfile 0
  ${IfNot} ${Silent}
  ${AndIf} $PassiveMode <> 1
  ${AndIf} $UpdateMode <> 1
  ; Maintenance installs may invoke the old uninstaller in place without /UPDATE.
  ${AndIf} $EXEDIR != $INSTDIR
  ${AndIf} $DeleteAppDataCheckboxState == "1"
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "$(mangoConfirmCleanup)" /SD IDNO IDYES mango_confirmed
    Goto mango_preserve
    mango_confirmed:
    StrCpy $MangoRemoveProfile 1
  ${EndIf}
  mango_preserve:
  StrCpy $DeleteAppDataCheckboxState 0
  !ifmacrodef MangoCleanupGpu
    !insertmacro MangoCleanupGpu
  !endif
  ; Полная очистка внутренних папок (кэши, rollback, старые бэкапы, webview).
  ; Только standalone uninstall с подтверждённой галочкой; при /UPDATE сюда не попадаем.
  ${If} $MangoRemoveProfile == "1"
    !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    nsExec::Exec '"$INSTDIR\mango-hub.exe" --uninstall-cleanup'
    Pop $0
  ${EndIf}
!macroend

; Missing, inaccessible or redirected directories must stop cleanup.
!macro MangoCheckDirectory path
  System::Call 'kernel32::GetFileAttributesW(w "${path}") i.r0'
  IntOp $0 $0 & 0x410
  IntCmp $0 16 0 mango_return mango_return
!macroend

!macro MangoDeleteAt path
  System::Call 'kernel32::GetFileAttributesW(w "${path}") i.r0'
  IntOp $0 $0 & 0x410
  ${If} $0 = 0
    Delete "${path}"
  ${EndIf}
!macroend

!macro MangoRemoveFile name
  !insertmacro MangoDeleteAt "$5\${name}"
!macroend

; Only Chromium's numbered LevelDB files, not arbitrary logs or user archives.
!macro MangoLevelDB
  Push $1
  Push $2
  Push $3
  Push $4
  FindFirst $1 $2 "$5\*"
  StrCmp $1 "" mango_db_done
  mango_db_loop:
    StrCmp $2 "" mango_db_close
    StrCpy $3 $2 6
    StrCpy $4 $2 9
    StrCmp $4 "MANIFEST-" 0 +2
      StrCpy $3 $2 6 9
    ; Prefix with 1 so leading zeros are always parsed as decimal.
    IntOp $3 "1$3" - 1000000
    IntFmt $3 "%06u" $3
    StrCmp $2 "$3.log" mango_db_delete
    StrCmp $2 "$3.ldb" mango_db_delete
    StrCmp $2 "$3.sst" mango_db_delete
    StrCmp $2 "MANIFEST-$3" mango_db_delete mango_db_next
    mango_db_delete:
      !insertmacro MangoDeleteAt "$5\$2"
    mango_db_next:
    FindNext $1 $2
    Goto mango_db_loop
  mango_db_close:
  FindClose $1
  mango_db_done:
  Pop $4
  Pop $3
  Pop $2
  Pop $1
!macroend

; Only delete snapshots whose ZIP comment matches the generated basename.
; Old unmarked archives cannot be distinguished from manual exports.
!macro MangoSnapshots kind
  System::Call 'kernel32::GetFileAttributesW(w "$5\${kind}-backups") i.r0'
  IntOp $0 $0 & 0x410
  ${If} $0 = 16
    Push $1
    Push $2
    Push $3
    Push $4
    FindFirst $1 $2 "$5\${kind}-backups\before-${kind}-???????????????????-????????-????-4???-????-????????????.mango"
    StrCmp $1 "" mango_${kind}_done
    mango_${kind}_loop:
      StrCmp $2 "" mango_${kind}_close
      System::Call 'kernel32::GetFileAttributesW(w "$5\${kind}-backups\$2") i.r0'
      IntOp $0 $0 & 0x410
      StrCmp $0 0 0 mango_${kind}_next
      ClearErrors
      FileOpen $3 "$5\${kind}-backups\$2" r
      IfErrors mango_${kind}_next
      StrLen $4 "MangoInternal:$2"
      FileSeek $3 -$4 END
      StrCpy $0 ""
      FileRead $3 $0
      FileClose $3
      IfErrors mango_${kind}_next
      StrCmpS $0 "MangoInternal:$2" 0 mango_${kind}_next
      !insertmacro MangoDeleteAt "$5\${kind}-backups\$2"
    mango_${kind}_next:
      FindNext $1 $2
      Goto mango_${kind}_loop
    mango_${kind}_close:
    FindClose $1
    mango_${kind}_done:
    Pop $4
    Pop $3
    Pop $2
    Pop $1
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $MangoRemoveProfile == "1"
    Push $0
    Push $5
    StrCpy $5 "$LOCALAPPDATA"
    Call :mango_data
    StrCpy $5 "$APPDATA"
    Call :mango_data
    Call :mango_bundle_view
    Call :mango_temp_view
    Goto mango_cleanup_done

    mango_bundle_view:
    !insertmacro MangoCheckDirectory "$LOCALAPPDATA"
    !insertmacro MangoCheckDirectory "$LOCALAPPDATA\com.bkmz214.mangomusic"
    StrCpy $5 "$LOCALAPPDATA\com.bkmz214.mangomusic\webview"
    Goto mango_webview

    mango_temp_view:
    !insertmacro MangoCheckDirectory "$TEMP"
    StrCpy $5 "$TEMP\MangoMusic-webview"
    Goto mango_webview

    mango_data:
    !insertmacro MangoCheckDirectory "$5"
    StrCpy $5 "$5\MangoMusic"
    !insertmacro MangoCheckDirectory "$5"
    StrCpy $5 "$5\data"
    !insertmacro MangoCheckDirectory "$5"
    !insertmacro MangoRemoveFile "history.json"
    !insertmacro MangoRemoveFile "listen.json"
    !insertmacro MangoRemoveFile "searches.json"
    !insertmacro MangoRemoveFile "catalog-playlists.json"
    !insertmacro MangoRemoveFile "playlist-covers.json"
    !insertmacro MangoRemoveFile "track-covers.json"
    !insertmacro MangoRemoveFile "taste-onboarding.json"
    !insertmacro MangoRemoveFile "onboarding.json"
    !insertmacro MangoRemoveFile "dislikes.json"
    !insertmacro MangoRemoveFile "features.json"
    !insertmacro MangoRemoveFile "ai-marks.json"
    !insertmacro MangoRemoveFile "library-vectors.json"
    !insertmacro MangoRemoveFile "yt-resolve.json"
    !insertmacro MangoRemoveFile "analysis-mode"
    !insertmacro MangoRemoveFile "ym-token.json"
    !insertmacro MangoRemoveFile "navidrome.toml"
    !insertmacro MangoRemoveFile "navidrome.db"
    !insertmacro MangoRemoveFile "navidrome.db-wal"
    !insertmacro MangoRemoveFile "navidrome.db-shm"
    !insertmacro MangoRemoveFile "catalog.db"
    !insertmacro MangoRemoveFile "catalog.db-wal"
    !insertmacro MangoRemoveFile "catalog.db-shm"
    !insertmacro MangoRemoveFile "config.json"
    !insertmacro MangoSnapshots restore
    !insertmacro MangoSnapshots update
    StrCpy $5 "$5\webview"
    mango_webview:
    !insertmacro MangoCheckDirectory "$5"
    StrCpy $5 "$5\EBWebView"
    !insertmacro MangoCheckDirectory "$5"
    StrCpy $5 "$5\Default"
    !insertmacro MangoCheckDirectory "$5"
    !insertmacro MangoDeleteAt "$5\Preferences"
    !insertmacro MangoDeleteAt "$5\Secure Preferences"
    System::Call 'kernel32::GetFileAttributesW(w "$5\Network") i.r0'
    IntOp $0 $0 & 0x410
    ${If} $0 = 16
      !insertmacro MangoDeleteAt "$5\Network\Cookies"
      !insertmacro MangoDeleteAt "$5\Network\Cookies-journal"
    ${EndIf}
    StrCpy $5 "$5\Local Storage"
    !insertmacro MangoCheckDirectory "$5"
    StrCpy $5 "$5\leveldb"
    !insertmacro MangoCheckDirectory "$5"
    !insertmacro MangoDeleteAt "$5\CURRENT"
    !insertmacro MangoDeleteAt "$5\LOG"
    !insertmacro MangoDeleteAt "$5\LOG.old"
    !insertmacro MangoLevelDB
    mango_return:
    Return
    mango_cleanup_done:
    Pop $5
    Pop $0
  ${EndIf}
!macroend
