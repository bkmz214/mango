use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::time::Duration;
#[cfg(not(windows))]
use tauri::menu::{Menu, MenuItem};
#[cfg(not(windows))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
#[cfg(windows)]
mod windows_tray;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
#[cfg(windows)]
use windows_tray::{build_tray, tray_ready};
mod model_store;
mod update_safety;

/// Job Object: ядро само гасит детей, когда умирает родитель.
///
/// Одного taskkill в пункте «Выход» мало: установщик обновления убивает
/// mango-music.exe через RestartManager, наш обработчик выхода при этом не
/// вызывается, а хаб и эмбеддер лежат внутри папки установки и держат файлы.
/// Тогда апдейт не затирает старые бинарники, и приложение продолжает
/// работать старым кодом. С Job Object дети умирают при любой смерти родителя.
#[cfg(target_os = "windows")]
fn attach_to_job(child: &std::process::Child) {
    use std::os::windows::io::AsRawHandle;
    use std::sync::OnceLock;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    static JOB: OnceLock<usize> = OnceLock::new();
    let job = *JOB.get_or_init(|| unsafe {
        let h = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if h.is_null() {
            log("job: CreateJobObjectW не удался");
            return 0;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let ok = SetInformationJobObject(
            h,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        if ok == 0 {
            log("job: SetInformationJobObject не удался");
        }
        h as usize
    });
    if job == 0 {
        return;
    }
    unsafe {
        let ok = AssignProcessToJobObject(job as _, child.as_raw_handle() as _);
        if ok == 0 {
            log("job: AssignProcessToJobObject не удался");
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn attach_to_job(_child: &std::process::Child) {}

/// PID сервисов, которые подняли мы сами: только их гасим при выходе.
/// None после начала выхода: поздняя проверка или повтор не запустят новый процесс.
static CHILD_PIDS: std::sync::Mutex<Option<Vec<u32>>> = std::sync::Mutex::new(Some(Vec::new()));

#[cfg(not(windows))]
fn tray_ready(app: &tauri::AppHandle) -> bool {
    app.tray_by_id("main").is_some()
}

/// Гасит поднятые нами сервисы. То, что человек запустил руками, не трогаем:
/// этих PID у нас нет.
fn kill_children() {
    let Some(pids) = CHILD_PIDS.lock().unwrap_or_else(|e| e.into_inner()).take() else {
        return;
    };
    for pid in &pids {
        #[cfg(target_os = "windows")]
        {
            let mut cmd = std::process::Command::new("taskkill");
            cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
            cmd.creation_flags(0x08000000);
            let _ = cmd.status();
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = std::process::Command::new("kill")
                .args(["-9", &pid.to_string()])
                .status();
        }
    }
    log(&format!("exit: погашено {} сервис(ов)", pids.len()));
}

/// Один раз на профиль объясняет, что остаётся работать в трее.
fn hint_once() {
    let Some(dir) = data_dir() else { return };
    let flag = dir.join("tray-hint-shown");
    if flag.exists() {
        return;
    }
    std::thread::spawn(move || {
        let _ = rfd::MessageDialog::new()
            .set_title("Mango Music")
            .set_description(
                "Музыка на паузе. Подготовка каталога продолжается в фоне.\n\nОткрыть обратно — иконка в трее или ярлык на рабочем столе.\nВыйти полностью — меню иконки в трее, пункт «Выход».",
            )
            .set_level(rfd::MessageLevel::Info)
            .show();
    });
    let _ = std::fs::write(&flag, b"1");
}

/// Показать окно из трея или по повторному запуску ярлыка.
fn show_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let hidden = matches!(w.is_visible(), Ok(false));
        if w.show().is_ok() && hidden {
            let _ = w.eval("window.dispatchEvent(new Event('mango:tray-show'))");
        }
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Иконка в трее: «Открыть» и «Выход». Крестик окна приложение не закрывает.
#[cfg(not(windows))]
fn build_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Открыть Mango Music", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let tray = TrayIconBuilder::with_id("main")
        .icon(tauri::include_image!("icons/32x32.png"))
        .tooltip("Mango Music — работает в фоне")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "quit" => {
                log("tray: выход");
                kill_children();
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    tray.build(app)?;
    if tray_ready(app) {
        log("tray: иконка поставлена");
    } else {
        log("tray: ожидаю готовности панели задач");
    }
    Ok(())
}

/// Слушает повторный запуск ярлыка: свернутое в трей приложение снова показывается.
fn watch_second_launch(app: tauri::AppHandle, listener: std::net::TcpListener) {
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut s) = stream else { continue };
            let _ = s.set_read_timeout(Some(Duration::from_millis(300)));
            let mut request = [0u8; 5];
            if s.read_exact(&mut request).is_err() || &request != b"show\n" {
                continue;
            }
            let _ = s.write_all(b"mango\n");
            log("instance: повторный запуск — показываю окно");
            show_main(&app);
        }
    });
}

/// Лог — в профиле, а не рядом с exe.
///
/// В Program Files писать нельзя, а в папке установки оставленный файл
/// мешает деинсталлятору снести каталог: он не пустой, RMDir не срабатывает.
/// В профиле лог удаляется вместе с данными по галке.
fn log_path() -> Option<PathBuf> {
    if let Some(dir) = data_dir() {
        let _ = std::fs::create_dir_all(&dir);
        return Some(dir.join("mango-crash.log"));
    }
    // Профиля нет (не Windows или нет LOCALAPPDATA) — падаем на прежнее место.
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("mango-crash.log")))
}

fn log(msg: &str) {
    if let Some(p) = log_path() {
        if let Ok(mut f) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(p)
        {
            let _ = writeln!(f, "{msg}");
        }
    }
}

/// Каталог профиля WebView2 (кэш, localStorage, cookies).
///
/// Рядом с exe — НЕЛЬЗЯ. Раньше здесь был откат на `exe/data`, и он срабатывал:
/// `app_local_data_dir()` в установленной сборке возвращал ошибку, профиль
/// WebView2 уезжал в папку установки. Последствия: запись в Program Files может
/// быть запрещена (тогда окно вообще не поднимется), а при обновлении профиль
/// теряется вместе со старой папкой. check-installed ловил это как «данные
/// легли рядом с exe» — и был прав.
///
/// Порядок: папка данных приложения (переживает обновление) → LOCALAPPDATA →
/// %TEMP% последним средством. Папка exe сюда не входит никогда.
fn pick_data_dir(app: &tauri::App) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    // Наш собственный data_dir(): в дереве разработчика это <корень>/data,
    // в установленном приложении — %LOCALAPPDATA%/MangoMusic/data.
    if let Some(d) = data_dir() {
        candidates.push(d.join("webview"));
    }
    if let Ok(p) = app.path().app_local_data_dir() {
        candidates.push(p.join("webview"));
    }
    candidates.push(std::env::temp_dir().join("MangoMusic-webview"));
    for c in candidates {
        if std::fs::create_dir_all(&c).is_ok() {
            return Some(c);
        }
    }
    None
}

/// Корень приложения: где лежат ресурсы (bin/, embedder/, navidrome.exe, модель).
///
/// Установленное приложение кладёт их рядом с exe, поэтому сначала смотрим туда.
/// Дерево разработчика узнаём по navidrome.toml вверх по каталогам — так exe из
/// target/release/ находит проект.
fn project_dir() -> Option<PathBuf> {
    let exe_dir = std::env::current_exe().ok()?.parent()?.to_path_buf();

    // 1. Установленное приложение: ресурсы рядом с exe.
    if exe_dir.join("navidrome.exe").is_file() && exe_dir.join("bin").is_dir() {
        return Some(exe_dir);
    }
    // 2. Тот же exe мог быть скопирован в корень проекта.
    if is_dev_tree(&exe_dir) {
        return Some(exe_dir);
    }
    // 3. Дерево разработчика: exe внутри target/, корень выше по дереву.
    // Метка — скрипт хаба, а не navidrome.toml: конфиг содержит пароль и пути
    // машины, в git он не едет, и опираться на него нельзя.
    let mut d = exe_dir;
    for _ in 0..8 {
        if is_dev_tree(&d) {
            return Some(d);
        }
        match d.parent() {
            Some(p) => d = p.to_path_buf(),
            None => break,
        }
    }
    None
}

/// Папка данных пользователя: каталог, история, настройки.
///
/// В Program Files писать нельзя, поэтому у установленного приложения данные
/// живут в %LOCALAPPDATA%/MangoMusic/data. В дереве разработчика — <корень>/data,
/// чтобы существующая история не переехала.
/// Дерево разработчика узнаём по скрипту хаба: в установленном приложении
/// tools/ нет вовсе, там лежат готовые exe.
fn is_dev_tree(dir: &std::path::Path) -> bool {
    dir.join("tools").join("hub-server.mjs").is_file()
}

/// Папка данных пользователя: каталог, история, настройки.
///
/// В дереве разработчика это <корень>/data — чтобы существующая история не
/// переехала. У установленного приложения рядом с exe писать нельзя (Program
/// Files) и опасно (удаление снесёт музыку и историю), поэтому данные живут
/// в %LOCALAPPDATA%/MangoMusic/data.
fn data_dir() -> Option<PathBuf> {
    if let Some(r) = project_dir() {
        if is_dev_tree(&r) {
            return Some(r.join("data"));
        }
    }
    let base = std::env::var("LOCALAPPDATA")
        .or_else(|_| std::env::var("APPDATA"))
        .ok()?;
    Some(PathBuf::from(base).join("MangoMusic").join("data"))
}

fn update_source<'a>(
    endpoint: Option<&str>,
    key: Option<&'a str>,
) -> Option<(tauri::Url, &'a str)> {
    let key = key?.trim();
    let url = tauri::Url::parse(endpoint?.trim()).ok()?;
    if key.is_empty()
        || url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    Some((url, key))
}

fn configured_update_source() -> Option<(tauri::Url, &'static str)> {
    update_source(
        option_env!("MANGO_UPDATE_ENDPOINT"),
        option_env!("MANGO_UPDATE_PUBLIC_KEY"),
    )
}

#[derive(Default)]
enum ReleaseSlot<T> {
    #[default]
    Idle,
    Offered(String, T),
    Downloading,
    Verified {
        id: String,
        release: T,
        bytes: Vec<u8>,
    },
    Ready {
        id: String,
        release: T,
        bytes: Vec<u8>,
        snapshot: PathBuf,
    },
}

impl<T> ReleaseSlot<T> {
    fn discard(&mut self, offer: &str) -> Result<(), &'static str> {
        if !matches!(self, Self::Verified { id, .. } | Self::Ready { id, .. } if id == offer) {
            return Err("release_changed");
        }
        *self = Self::Idle;
        Ok(())
    }

    fn offer(&mut self, release: T) -> Result<String, &'static str> {
        if !matches!(self, Self::Idle | Self::Offered(..)) {
            return Err("busy");
        }
        let id = uuid::Uuid::new_v4().to_string();
        *self = Self::Offered(id.clone(), release);
        Ok(id)
    }

    fn begin(&mut self, id: &str) -> Result<T, &'static str> {
        match self {
            Self::Downloading | Self::Verified { .. } | Self::Ready { .. } => return Err("busy"),
            Self::Offered(expected, _) if expected == id => (),
            _ => return Err("release_changed"),
        }
        let Self::Offered(_, release) = std::mem::replace(self, Self::Downloading) else {
            unreachable!()
        };
        Ok(release)
    }

    fn snapshot(
        &mut self,
        offer: &str,
        dir: &std::path::Path,
        web: &[u8],
        hub: &[u8],
    ) -> Result<(), &'static str> {
        if !matches!(self, Self::Verified { id, .. } if id == offer) {
            return Err("release_changed");
        }
        let Self::Verified { id, release, bytes } = std::mem::take(self) else {
            unreachable!()
        };
        std::fs::create_dir_all(dir).map_err(|_| "snapshot_failed")?;
        let snapshot =
            profile_archive::update_snapshot(dir, web, hub).map_err(|e| match e.kind() {
                std::io::ErrorKind::StorageFull => "no_space",
                _ => "snapshot_failed",
            })?;
        *self = Self::Ready {
            id,
            release,
            bytes,
            snapshot,
        };
        Ok(())
    }

    fn install(
        &self,
        offer: &str,
        launch: impl FnOnce(&T, &[u8], &std::path::Path) -> Result<(), &'static str>,
    ) -> Result<(), &'static str> {
        match self {
            Self::Ready {
                id,
                release,
                bytes,
                snapshot,
            } if id == offer => launch(release, bytes, snapshot),
            _ => Err("release_changed"),
        }
    }
}

struct AppRelease {
    update: tauri_plugin_updater::Update,
    rollback: Option<update_safety::Rollback>,
}

type MangoUpdates = std::sync::Mutex<ReleaseSlot<AppRelease>>;

async fn manage_rollback(
    app: tauri::AppHandle,
    action: update_safety::Action,
) -> Result<(), &'static str> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<MangoUpdates>();
        let slot = state.try_lock().map_err(|_| "busy")?;
        if !matches!(*slot, ReleaseSlot::Idle | ReleaseSlot::Offered(..)) {
            return Err("busy");
        }
        update_safety::manage(&app, action)
    })
    .await
    .map_err(|_| "rollback_unavailable")?
}

#[tauri::command]
async fn rollback_mango_update(app: tauri::AppHandle) -> Result<(), &'static str> {
    manage_rollback(app, update_safety::Action::Install).await
}

#[tauri::command]
async fn remove_mango_rollback(app: tauri::AppHandle) -> Result<(), &'static str> {
    manage_rollback(app, update_safety::Action::Remove).await
}

#[tauri::command]
async fn confirm_mango_update(app: tauri::AppHandle) -> Result<(), &'static str> {
    manage_rollback(app, update_safety::Action::Confirm).await
}

#[tauri::command]
async fn install_mango_update(app: tauri::AppHandle, offer_id: String) -> Result<(), &'static str> {
    configured_update_source().ok_or("configuration")?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<MangoUpdates>();
        let mut slot = state.lock().map_err(|_| "busy")?;
        let result = slot.install(&offer_id, |release, bytes, snapshot| {
            update_safety::verify_install(snapshot, bytes)?;
            if let Some(rollback) = &release.rollback {
                rollback.verify(&release.update, snapshot)?;
            }
            release.update.install(bytes).map_err(|_| "install_failed")
        });
        if result == Err("rollback_unavailable") {
            if let ReleaseSlot::Ready { id, release, .. } = std::mem::take(&mut *slot) {
                *slot = ReleaseSlot::Offered(id, release);
            }
        }
        result
    })
    .await
    .map_err(|_| "install_failed")?
}

#[tauri::command]
async fn check_mango_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, MangoUpdates>,
) -> Result<serde_json::Value, &'static str> {
    use tauri_plugin_updater::UpdaterExt;
    let Some((url, key)) = configured_update_source() else {
        return Ok(serde_json::json!({"status":"disabled"}));
    };
    let updater = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|_| "configuration")?
        .pubkey(key)
        .timeout(std::time::Duration::from_secs(20))
        .version_comparator(|current, release| stable_upgrade(&current, &release.version))
        .build()
        .map_err(|_| "configuration")?;
    let Some(release) = updater.check().await.map_err(|_| "check_failed")? else {
        return Ok(serde_json::json!({"status":"current"}));
    };
    if release.signature.trim().is_empty() {
        return Err("missing_signature");
    }
    if release.download_url.scheme() != "https" {
        return Err("invalid_release");
    }
    let notes: String = release
        .body
        .as_deref()
        .unwrap_or_default()
        .chars()
        .take(8000)
        .collect();
    let mut info = serde_json::json!({"status":"available", "version": release.version,
        "notes": notes, "size": release.raw_json.get("size").and_then(|v| v.as_u64())});
    info["offerId"] = state
        .lock()
        .map_err(|_| "busy")?
        .offer(AppRelease {
            update: release,
            rollback: None,
        })?
        .into();
    Ok(info)
}

#[tauri::command]
async fn prepare_mango_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, MangoUpdates>,
    offer_id: String,
    version: String,
    save_rollback: bool,
) -> Result<(), &'static str> {
    configured_update_source().ok_or("configuration")?;
    let mut release = state.lock().map_err(|_| "busy")?.begin(&offer_id)?;
    let result = async {
        if release.update.version != version {
            return Err("release_changed");
        }
        update_safety::check_installation()?;
        release.update.timeout = Some(std::time::Duration::from_secs(3600));
        // Finish the previous download before allocating the next large package.
        use tauri::Emitter;
        let progress = |stage: &'static str| {
            let mut bytes = 0u64;
            let mut last = None::<std::time::Instant>;
            let id = &offer_id;
            let handle = &app;
            move |chunk: usize, total: Option<u64>| {
                bytes += chunk as u64;
                if total != Some(bytes) && last.is_some_and(|t| t.elapsed().as_millis() < 200) {
                    return;
                }
                last = Some(std::time::Instant::now());
                let _ = handle.emit(
                    "mango-progress",
                    serde_json::json!({"offerId":id,"stage":stage,"bytes":bytes,"total":total}),
                );
            }
        };
        release.rollback = if save_rollback {
            Some(
                update_safety::prepare(&release.update, || progress("rollback"))
                    .await
                    .map_err(|e| {
                        if e == "no_space" {
                            "rollback_no_space"
                        } else {
                            e
                        }
                    })?,
            )
        } else {
            None
        };
        let download = download_with_retry(&release.update, || progress("update")).await;
        let bytes = verified_download(&version, &release.update.version, download)?;
        let _ = app.emit(
            "mango-progress",
            serde_json::json!({"offerId":offer_id,"stage":"snapshot","bytes":0}),
        );
        Ok(bytes)
    }
    .await;
    let mut slot = state.lock().map_err(|_| "busy")?;
    *slot = match result {
        Ok(bytes) => ReleaseSlot::Verified {
            id: offer_id,
            release,
            bytes,
        },
        Err(error) => {
            *slot = if matches!(error, "rollback_unavailable" | "rollback_no_space") {
                ReleaseSlot::Offered(offer_id, release)
            } else {
                ReleaseSlot::Idle
            };
            return Err(error);
        }
    };
    Ok(())
}

#[tauri::command]
fn discard_mango_update(
    state: tauri::State<'_, MangoUpdates>,
    offer_id: String,
) -> Result<(), &'static str> {
    state.lock().map_err(|_| "busy")?.discard(&offer_id)
}

#[tauri::command]
async fn snapshot_mango_update(
    state: tauri::State<'_, MangoUpdates>,
    offer_id: String,
    web: String,
    hub: String,
) -> Result<(), &'static str> {
    let dir = data_dir().ok_or("snapshot_failed")?.join("update-backups");
    state
        .lock()
        .map_err(|_| "busy")?
        .snapshot(&offer_id, &dir, web.as_bytes(), hub.as_bytes())
}

fn retry_download(error: &tauri_plugin_updater::Error, attempt: u64) -> bool {
    use tauri_plugin_updater::Error;
    if attempt >= 2 {
        return false;
    }
    match error {
        Error::Reqwest(e) => e.is_timeout() || e.is_connect() || e.is_body() || e.is_decode(),
        // Tauri 2.14 reports HTTP status as text rather than a typed status code.
        Error::Network(message) => matches!(
            message
                .strip_prefix("Download request failed with status: ")
                .and_then(|s| s.split_whitespace().next()),
            Some("408" | "429" | "500" | "502" | "503" | "504")
        ),
        _ => false,
    }
}

async fn download_with_retry<F: FnMut(usize, Option<u64>) + Send>(
    update: &tauri_plugin_updater::Update,
    progress: impl Fn() -> F + Send,
) -> tauri_plugin_updater::Result<Vec<u8>> {
    let mut attempt = 0;
    loop {
        let result = update.download(progress(), || {}).await;
        if !matches!(&result, Err(e) if retry_download(e, attempt)) {
            return result;
        }
        attempt += 1;
        let _ = tauri::async_runtime::spawn_blocking(move || {
            std::thread::sleep(std::time::Duration::from_secs(attempt))
        })
        .await;
    }
}

fn verified_download(
    selected: &str,
    version: &str,
    download: tauri_plugin_updater::Result<Vec<u8>>,
) -> Result<Vec<u8>, &'static str> {
    use tauri_plugin_updater::Error;
    if selected != version {
        return Err("release_changed");
    }
    // Update::download returns bytes only after Tauri verifies the signature.
    let bytes = download.map_err(|error| match error {
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::MissingSignedVersion
        | Error::SignedVersionMismatch { .. } => "invalid_signature",
        _ => "download_failed",
    })?;
    if bytes.is_empty() {
        return Err("download_failed");
    }
    Ok(bytes)
}

#[test]
fn update_retries_only_temporary_download_failures() {
    use tauri_plugin_updater::Error;
    let network =
        |code| Error::Network(format!("Download request failed with status: {code} Test"));
    assert!(retry_download(&network(503), 0));
    assert!(retry_download(&network(429), 1));
    assert!(!retry_download(&network(503), 2));
    assert!(!retry_download(&network(404), 0));
    assert!(!retry_download(&Error::MissingSignedVersion, 0));
    assert!(stable_upgrade(
        &"2.0.5".parse().unwrap(),
        &"2.0.6".parse().unwrap()
    ));
    assert_eq!(
        verified_download("2.0.6", "2.0.5", Ok(vec![1])),
        Err("release_changed")
    );
}

// Ignore build metadata: a repack of the same release is not an upgrade.
fn stable_upgrade(current: &semver::Version, candidate: &semver::Version) -> bool {
    candidate.pre.is_empty() && candidate.cmp_precedence(current).is_gt()
}

#[cfg(test)]
mod update_policy_tests {
    use super::stable_upgrade;
    use semver::Version;

    #[test]
    fn failed_profile_collection_can_release_only_its_own_download() {
        let mut slot = super::ReleaseSlot::Verified {
            id: "current".into(),
            release: "v2",
            bytes: vec![1],
        };
        assert_eq!(slot.discard("old"), Err("release_changed"));
        assert_eq!(slot.offer("v3"), Err("busy"));
        slot.discard("current").unwrap();
        let next = slot.offer("v3").unwrap();
        assert_eq!(slot.discard("current"), Err("release_changed"));
        assert_eq!(slot.begin(&next).unwrap(), "v3");
    }

    #[test]
    fn snapshot_requires_matching_download_and_uses_latest_profile() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut slot = super::ReleaseSlot::Verified {
            id: "current".into(),
            release: "v2",
            bytes: vec![1],
        };
        let web = br#"{"settings":{},"history":[],"onlineLikes":[{"title":"new"}]}"#;
        let hub = br#"{"playlists":[]}"#;
        assert_eq!(
            slot.snapshot("stale", &dir, web, hub),
            Err("release_changed")
        );
        assert!(!dir.exists());
        slot.snapshot("current", &dir, web, hub).unwrap();
        assert!(slot.snapshot("current", &dir, web, hub).is_err());
        assert_eq!(
            slot.install("stale", |_, _, _| panic!()),
            Err("release_changed")
        );
        assert_eq!(
            slot.install("current", |release, bytes, path| {
                assert_eq!((*release, bytes), ("v2", &[1u8][..]));
                assert!(path.is_file());
                Err("rollback_unavailable")
            }),
            Err("rollback_unavailable")
        );
        let super::ReleaseSlot::Ready {
            snapshot,
            release,
            bytes,
            ..
        } = &slot
        else {
            panic!()
        };
        assert_eq!((*release, bytes.as_slice()), ("v2", &[1u8][..]));
        let snapshot = snapshot.clone();
        assert_eq!(slot.discard("stale"), Err("release_changed"));
        slot.discard("current").unwrap();
        assert!(slot.offer("v3").is_ok());
        assert_eq!(
            super::profile_archive::inspect_archive(&snapshot)
                .unwrap()
                .web,
            web
        );
        std::fs::remove_file(snapshot).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn only_latest_offer_can_start_one_download() {
        let mut slot = super::ReleaseSlot::<String>::default();
        let old = slot.offer("package A".into()).unwrap();
        let new = slot.offer("package B".into()).unwrap();
        assert_eq!(slot.begin(&old).unwrap_err(), "release_changed");
        assert_eq!(slot.begin(&new).unwrap(), "package B");
        assert_eq!(slot.begin(&new).unwrap_err(), "busy");
        assert_eq!(slot.offer("package C".into()).unwrap_err(), "busy");
    }

    #[test]
    fn snapshot_only_after_verified_download_of_selected_release() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let web = br#"{"settings":{},"history":[],"onlineLikes":[]}"#;
        let hub = br#"{"playlists":[]}"#;
        let prepare = |version, result| super::verified_download("0.2.0", version, result);
        assert_eq!(
            prepare("0.3.0", Ok(vec![1])).unwrap_err(),
            "release_changed"
        );
        assert_eq!(
            prepare(
                "0.2.0",
                Err(tauri_plugin_updater::Error::SignatureUtf8(String::new()))
            )
            .unwrap_err(),
            "invalid_signature"
        );
        assert!(!root.exists());
        std::fs::create_dir(&root).unwrap();
        let bytes = prepare("0.2.0", Ok(vec![1, 2])).unwrap();
        let mut slot = super::ReleaseSlot::Verified {
            id: "test".into(),
            release: "0.2.0",
            bytes,
        };
        slot.snapshot("test", &root, web, hub).unwrap();
        let super::ReleaseSlot::Ready {
            snapshot: path,
            bytes,
            ..
        } = slot
        else {
            panic!()
        };
        assert_eq!(bytes, [1, 2]);
        let copy = super::profile_archive::inspect_archive(&path).unwrap();
        assert_eq!(copy.web, web);
        assert_eq!(copy.hub, hub);
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(root).unwrap();
    }

    #[test]
    fn requires_both_build_settings_before_checking() {
        let endpoint = Some("https://example.invalid/latest.json");
        let key = Some("fixture");
        assert!(super::update_source(endpoint, key).is_some());
        assert!(super::update_source(None, key).is_none());
        assert!(super::update_source(endpoint, None).is_none());
        assert!(super::update_source(endpoint, Some("  ")).is_none());
        for invalid in [
            "",
            "bad",
            "http://example.invalid",
            "https://user@example.invalid",
        ] {
            assert!(super::update_source(Some(invalid), key).is_none());
        }
    }

    #[test]
    fn offers_only_newer_stable_releases() {
        for (installed, available, expected) in [
            ("0.1.0", "0.2.0", true),
            ("0.9.0", "0.10.0", true),
            ("0.1.0", "0.1.0", false),
            ("0.2.0", "0.1.0", false),
            ("0.1.0", "0.2.0-beta.1", false),
            ("0.2.0-beta.1", "0.2.0", true),
            ("0.2.0+1", "0.2.0+2", false),
        ] {
            let current = Version::parse(installed).unwrap();
            let candidate = Version::parse(available).unwrap();
            assert_eq!(
                stable_upgrade(&current, &candidate),
                expected,
                "{installed} -> {available}"
            );
        }
    }
}

fn port_up(port: u16) -> bool {
    let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    TcpStream::connect_timeout(&addr, Duration::from_millis(400)).is_ok()
}

/// Файл для stdout/stderr сервиса: иначе причина падения не видна.
fn service_log(name: &str) -> Option<std::fs::File> {
    // Логи — в папку данных: рядом с exe в Program Files писать нельзя.
    let dir = data_dir()?.join("tmp");
    let _ = std::fs::create_dir_all(&dir);
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join(format!("{name}-app.log")))
        .ok()
}

/// Отвечает ли на порту именно тот сервис, которого мы ждём.
///
/// `port_up` возвращает true для любого слушателя. Из-за этого чужой процесс
/// на нашем порту выглядел как «уже запущено», и приложение молча подключалось
/// к чужой программе вместо своей.
///
/// `accept_status` — для Navidrome: на /rest он отвечает 401 при неверном
/// пароле, и это всё равно он.
fn probe_service(port: u16, path: &str, needle: &str, accept_status: bool) -> bool {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_millis(800))
        .timeout(Duration::from_millis(2000))
        .build();
    let url = format!("http://127.0.0.1:{port}{path}");
    match agent.get(&url).call() {
        Ok(r) => r.into_string().map(|s| s.contains(needle)).unwrap_or(false),
        Err(ureq::Error::Status(_, r)) => {
            let body = r.into_string().unwrap_or_default();
            body.contains(needle) || accept_status
        }
        Err(_) => false,
    }
}

/// Состояние сервисов для человека, а не только для лога.
///
/// Файл читает хаб и отдаёт в /health, фронт показывает баннером. Без него
/// «Navidrome не запустился» оставалось строкой в логе, а пользователь видел
/// пустую библиотеку и не понимал, что случилось.
fn service_state(name: &str, state: &str, detail: &str) {
    if let Some(data) = data_dir() {
        // Параллельные проверки обновляют разные записи одного файла.
        static WRITER: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _guard = WRITER.lock().unwrap_or_else(|e| e.into_inner());
        let file = data.join("services.json");
        let mut map: serde_json::Value = std::fs::read_to_string(&file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_else(|| serde_json::json!({}));
        if !map.is_object() {
            map = serde_json::json!({});
        }
        map[name] = serde_json::json!({ "state": state, "detail": detail });
        if let Ok(text) = serde_json::to_string_pretty(&map) {
            let _ = std::fs::write(&file, text);
        }
    }
    if detail.is_empty() {
        log(&format!("{name}: {state}"));
    } else {
        log(&format!("{name}: {state} ({detail})"));
    }
}

fn wait_port(port: u16, secs: u64) -> bool {
    let deadline = std::time::Instant::now() + Duration::from_secs(secs);
    while std::time::Instant::now() < deadline {
        if port_up(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    false
}

/// Запускает сервис с сохранением вывода и проверяет, что порт реально открылся.
/// Две попытки: одиночный спавн на гонке старта молча терялся.
fn spawn_logged<F>(port: u16, name: &str, make: F)
where
    F: Fn() -> std::process::Command,
{
    for attempt in 1..=2u32 {
        let mut cmd = make();
        if let Some(f) = service_log(name) {
            if let Ok(f2) = f.try_clone() {
                cmd.stdout(std::process::Stdio::from(f));
                cmd.stderr(std::process::Stdio::from(f2));
            }
        }
        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x4000;
            cmd.creation_flags(
                CREATE_NO_WINDOW
                    | if name == "embedder" {
                        BELOW_NORMAL_PRIORITY_CLASS
                    } else {
                        0
                    },
            );
        }
        // Выход не должен пропустить процесс между spawn и регистрацией PID.
        let result = {
            let mut children = CHILD_PIDS.lock().unwrap_or_else(|e| e.into_inner());
            let Some(pids) = children.as_mut() else {
                return;
            };
            cmd.spawn().inspect(|child| {
                attach_to_job(child);
                pids.push(child.id());
            })
        };
        match result {
            Ok(mut child) => {
                let pid = child.id();
                log(&format!("{name}: spawned pid {pid} (try {attempt})"));
                if wait_port(port, 15) {
                    log(&format!("{name}: up on {port}"));
                    service_state(name, "ok", "");
                    return;
                }
                match child.try_wait() {
                    Ok(Some(st)) => log(&format!(
                        "{name}: exited before listening, code {:?}",
                        st.code()
                    )),
                    Ok(None) => log(&format!("{name}: alive but port {port} not listening")),
                    Err(e) => log(&format!("{name}: try_wait ERR {e}")),
                }
            }
            Err(e) => log(&format!("{name}: spawn ERR {e}")),
        }
        if attempt == 1 {
            log(&format!("{name}: retry once"));
            std::thread::sleep(Duration::from_millis(900));
        }
    }
    log(&format!("{name}: FAILED to start on port {port}"));
    service_state(name, "failed", &format!("не поднялся на порту {port}"));
}

/// Navidrome: поднимаем, если 4533 закрыт.
fn ensure_server() {
    if port_up(4533) {
        // Порт занят — но чей он? Раньше любой слушатель считался своим.
        if probe_service(
            4533,
            "/rest/ping.view?u=&p=&v=1.16.1&c=Mango&f=json",
            "subsonic-response",
            true,
        ) {
            service_state("navidrome", "ok", "уже запущен");
        } else {
            service_state("navidrome", "foreign", "порт 4533 занят другой программой");
        }
        return;
    }
    let Some(dir) = project_dir() else {
        log("server: project dir not found");
        return;
    };
    let Some(data) = data_dir() else {
        log("server: data dir not found");
        return;
    };
    let _ = std::fs::create_dir_all(data.join("tmp"));
    // Запуск из нейтральной папки: из папки проекта Navidrome не открывает базу.
    let runtime = std::env::var("LOCALAPPDATA")
        .map(|p| PathBuf::from(p).join("MangoMusic").join("runtime"))
        .unwrap_or_else(|_| dir.join("runtime"));
    let _ = std::fs::create_dir_all(&runtime);
    let exe = runtime.join("navidrome.exe");
    if let Err(err) = sync_runtime(&dir.join("navidrome.exe"), &exe) {
        log(&format!("server: runtime copy failed: {err}"));
        service_state(
            "navidrome",
            "error",
            "Не удалось подготовить сервер библиотеки",
        );
        return;
    }
    if !exe.is_file() {
        log("server: navidrome.exe missing");
        service_state("navidrome", "missing", "в поставке нет navidrome.exe");
        return;
    }
    let Some((cfg, password)) = ensure_navidrome_toml(&dir, &data) else {
        log("server: не удалось подготовить профиль Navidrome");
        service_state(
            "navidrome",
            "error",
            "Проверьте, что база и настройки библиотеки восстановлены вместе",
        );
        return;
    };
    // Готовая пустая база: Navidrome на чистой базе падает на миграции.
    ensure_navidrome_db(&dir, &data);
    if data.join("navidrome.db").is_file() {
        let _ = std::fs::remove_file(data.join(".navidrome-setup-pending"));
    }
    std::thread::spawn(move || {
        spawn_logged(4533, "navidrome", || {
            let mut cmd = std::process::Command::new(&exe);
            cmd.arg("--configfile").arg(&cfg).current_dir(&runtime);
            // Пароль админа Navidrome читает только отсюда: [Dev] в toml игнорируется.
            cmd.env("ND_DEVAUTOCREATEADMINPASSWORD", &password);
            cmd
        });
    });
}

/// Папка библиотеки по умолчанию — те же два места, что выбирает хаб.
///
/// Хаб пишет свой выбор в config.json, но Navidrome поднимается раньше хаба,
/// поэтому при первом запуске решать приходится здесь. Порядок обязан совпадать
/// с config.mjs:defaultLibrary(), иначе Navidrome будет сканировать одну папку,
/// а скачивать приложение — в другую.
fn default_library_dir() -> PathBuf {
    let home = std::env::var("USERPROFILE").unwrap_or_else(|_| ".".into());
    let first = PathBuf::from(&home).join("Music").join("Mango Music");
    if std::fs::create_dir_all(&first).is_ok() {
        return first;
    }
    let local = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(&home).join("AppData").join("Local"));
    let second = local.join("MangoMusic").join("library");
    if std::fs::create_dir_all(&second).is_ok() {
        return second;
    }
    first
}

/// Папка библиотеки: из config.json, иначе значение по умолчанию.
fn library_dir(data: &std::path::Path) -> PathBuf {
    std::fs::read_to_string(data.join("config.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| {
            v.pointer("/paths/library")
                .and_then(|x| x.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(PathBuf::from)
        })
        .unwrap_or_else(default_library_dir)
}

/// Конфиг Navidrome. У друга путей разработчика нет, поэтому файл создаётся сам.
///
/// Если пользователь уже настроил библиотеку в мастере — берём её из
/// data/config.json. Иначе MusicFolder = %USERPROFILE%\\Music, а пароль
/// генерируется и записывается в config.json, чтобы приложение знало его.
fn ensure_navidrome_toml(
    root: &std::path::Path,
    data: &std::path::Path,
) -> Option<(PathBuf, String)> {
    // Готовый конфиг берём где он уже лежит: в дереве разработчика — в корне
    // проекта, у установленного приложения — в папке данных. Рядом с exe в
    // Program Files писать нельзя, поэтому новый файл создаётся в data.
    let existing = [root.join("navidrome.toml"), data.join("navidrome.toml")]
        .into_iter()
        .find(|p| p.is_file());
    let cfg_file = data.join("config.json");
    let cfg: serde_json::Value = match std::fs::read_to_string(&cfg_file) {
        Ok(text) => serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => serde_json::json!({}),
        Err(_) => return None,
    };
    if !cfg.is_object()
        || ["paths", "navidrome"]
            .iter()
            .any(|k| cfg.get(*k).is_some_and(|v| !v.is_null() && !v.is_object()))
    {
        return None;
    }
    let pick = |ptr: &str| -> Option<String> {
        cfg.pointer(ptr)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };

    // Разрешаем повтор первого запуска только до создания базы.
    let db = data.join("navidrome.db");
    let pending = data.join(".navidrome-setup-pending");
    if db.try_exists().ok()? {
        if !db.is_file() || !cfg_file.is_file() {
            return None;
        }
        if pending.try_exists().ok()? {
            std::fs::remove_file(&pending).ok()?;
        }
    } else if [
        "navidrome.db-wal",
        "navidrome.db-shm",
        "navidrome.db-journal",
    ]
    .iter()
    .any(|name| data.join(name).try_exists().unwrap_or(true))
        || (pick("/navidrome/password").is_some() && !pending.is_file())
    {
        log("server: неполный профиль, создание пустой библиотеки остановлено");
        return None;
    }

    // Путь библиотеки решает приложение, а не Navidrome: иначе он просканирует
    // %USERPROFILE%\Music, пока приложение качает в свою папку, и скачанное
    // не появится в библиотеке.
    let music_path = pick("/paths/library")
        .map(PathBuf::from)
        .unwrap_or_else(default_library_dir);
    let _ = std::fs::create_dir_all(&music_path);
    let music = music_path.display().to_string();
    let (password, generated) = match pick("/navidrome/password") {
        Some(p) => (p, false),
        None if data.join("navidrome.db").exists() => (String::new(), false),
        None => (random_password(), true),
    };
    let _ = std::fs::create_dir_all(data);
    if generated || pick("/paths/library").is_none() {
        let mut next = cfg.clone();
        if generated {
            std::fs::write(&pending, b"pending").ok()?;
            next["navidrome"]["password"] = password.clone().into();
        }
        next["paths"]["library"] = music.clone().into();
        let temp = data.join(format!("config-{}.tmp", uuid::Uuid::new_v4()));
        let bytes = serde_json::to_vec_pretty(&next).ok()?;
        if std::fs::write(&temp, bytes)
            .and_then(|_| std::fs::rename(&temp, &cfg_file))
            .is_err()
        {
            let _ = std::fs::remove_file(temp);
            return None;
        }
    }
    if let Some(toml) = existing {
        return Some((toml, password));
    }
    let toml = data.join("navidrome.toml");
    // [Dev] AutoCreateAdminPassword в toml НЕ читается (проверено: админ не
    // создаётся). Navidrome берёт его только из ND_DEVAUTOCREATEADMINPASSWORD,
    // поэтому пароль передаётся переменной окружения при спавне.
    let text = format!(
        "MusicFolder = {:?}\nDataFolder = {:?}\nCacheFolder = {:?}\nAddress = \"127.0.0.1\"\nPort = 4533\nAutoImportPlaylists = true\n\n[Scanner]\nSchedule = \"0 * * * *\"\n",
        music,
        data.display().to_string(),
        data.join("cache").display().to_string(),
    );
    if let Err(e) = std::fs::write(&toml, text) {
        log(&format!("server: navidrome.toml не записался: {e}"));
        return None;
    }
    log(&format!("server: navidrome.toml создан (library {music})"));

    Some((toml, password))
}

#[test]
fn interrupted_setup_recovers_without_replacing_existing_data() {
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let music = dir.join("Music");
    std::fs::create_dir_all(&music).unwrap();
    let file = dir.join("config.json");
    std::fs::write(
        &file,
        serde_json::json!({"paths":{"library": music}, "keep":42}).to_string(),
    )
    .unwrap();
    std::fs::write(dir.join("navidrome.toml"), "# existing").unwrap();
    let first = ensure_navidrome_toml(&dir, &dir).unwrap().1;
    assert!(!first.is_empty());
    assert!(ensure_navidrome_toml(&dir, &dir).unwrap().1 == first);
    assert_eq!(library_dir(&dir), music);
    assert!(std::fs::read_to_string(&file).unwrap().contains("42"));
    std::fs::write(&file, "{").unwrap();
    assert!(ensure_navidrome_toml(&dir, &dir).is_none());
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "{");
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn partial_local_profile_never_provisions_over_the_remaining_half() {
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let music = dir.join("Music");
    std::fs::create_dir_all(&music).unwrap();
    let db = dir.join("navidrome.db");
    let config = dir.join("config.json");
    let text = serde_json::json!({"paths":{"library":music},"navidrome":{"password":"fixture"}})
        .to_string();
    std::fs::write(&config, &text).unwrap();
    let missing_db = ensure_navidrome_toml(&dir, &dir).is_none();
    assert_eq!(std::fs::read_to_string(&config).unwrap(), text);
    std::fs::write(&db, b"existing").unwrap();
    std::fs::write(dir.join("navidrome.toml"), "# local").unwrap();
    assert!(ensure_navidrome_toml(&dir, &dir).is_some());
    std::fs::remove_file(&config).unwrap();
    // Avoid falling back to the user's actual Music folder on regressions.
    assert!(missing_db);
    assert!(ensure_navidrome_toml(&dir, &dir).is_none());
    assert!(!config.exists());
    std::fs::remove_file(&db).unwrap();
    std::fs::write(dir.join("navidrome.db-wal"), b"remaining").unwrap();
    assert!(ensure_navidrome_toml(&dir, &dir).is_none());
    assert!(!config.exists());
    std::fs::remove_dir_all(dir).unwrap();
}

/// Кладёт готовую пустую базу Navidrome, если своей ещё нет.
///
/// На чистой базе Navidrome падает на миграции 20241024125533 (drop table album
/// → unable to open database file). Проверено на 0.63 и 0.65. Поэтому в поставке
/// едет база с уже применённой схемой: миграции не запускаются вовсе.
fn ensure_navidrome_db(root: &std::path::Path, data: &std::path::Path) {
    let db = data.join("navidrome.db");
    if db.is_file() {
        return;
    }
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join("navidrome-seed.db"));
        }
    }
    candidates.push(root.join("navidrome-seed.db"));
    let Some(seed) = candidates.into_iter().find(|p| p.is_file()) else {
        log("server: navidrome-seed.db не найден, будет чистая база");
        return;
    };
    let _ = std::fs::create_dir_all(data);
    match std::fs::copy(&seed, &db) {
        Ok(_) => log("server: база Navidrome создана из шаблона"),
        Err(e) => log(&format!("server: шаблон базы не скопировался: {e}")),
    }
}

fn random_password() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

/// Hub (поиск/скачивание): порт 4540.
///
/// Сначала пробуем собранный `mango-hub.exe` — в нём самом лежит Node, и на
/// машине друга системный Node не нужен. Если бандла нет (дерево разработчика
/// без сборки), падаем обратно на `node tools/hub-server.mjs`.
fn ensure_hub() {
    if port_up(4540) {
        if probe_service(4540, "/health", "schemaVersion", false) {
            service_state("hub", "ok", "уже запущен");
        } else {
            service_state("hub", "foreign", "порт 4540 занят другой программой");
        }
        return;
    }
    let Some(dir) = project_dir() else { return };
    let bundled = hub_bin(&dir);
    let script = dir.join("tools").join("hub-server.mjs");
    if bundled.is_none() && !script.is_file() {
        log("hub: ни бандла, ни скрипта");
        service_state("hub", "missing", "в поставке нет mango-hub.exe");
        return;
    }
    std::thread::spawn(move || {
        spawn_logged(4540, "hub", || {
            let mut cmd = match &bundled {
                Some(exe) => {
                    log(&format!("hub: бандл {}", exe.display()));
                    std::process::Command::new(exe)
                }
                None => {
                    log("hub: бандла нет, запускаю node tools/hub-server.mjs");
                    let mut c = std::process::Command::new("node");
                    c.arg(&script);
                    c
                }
            };
            // Рабочая папка — корень проекта: от неё хаб считает data/, bin/ и embedder/.
            cmd.current_dir(&dir);
            // Данные — отдельно: у установленного приложения это %LOCALAPPDATA%.
            if let Some(d) = data_dir() {
                cmd.env("MANGO_DATA_DIR", d);
            }
            cmd
        });
    });
}

/// Где лежит собранный хаб: рядом с приложением, в build/ или в корне проекта.
fn hub_bin(dir: &std::path::Path) -> Option<PathBuf> {
    let name = if cfg!(windows) {
        "mango-hub.exe"
    } else {
        "mango-hub"
    };
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join(name));
        }
    }
    candidates.push(dir.join(name));
    candidates.push(dir.join("build").join(name));
    candidates.into_iter().find(|p| p.is_file())
}

/// Эмбеддер: порт 8090. Без него онбординг и векторы не считаются.
///
fn reported_mode(response: &str) -> Option<&'static str> {
    let health: serde_json::Value = serde_json::from_str(response).ok()?;
    if health["state"] != "ok" {
        return None;
    }
    match health["backend"].as_str()? {
        "onnx" => Some("onnx"),
        "torch" if health["device"].as_str()?.starts_with("cuda") => Some("torch"),
        _ => None,
    }
}

#[tauri::command]
async fn get_analysis_mode() -> Option<&'static str> {
    tauri::async_runtime::spawn_blocking(|| {
        let agent = ureq::AgentBuilder::new()
            .redirects(0)
            .timeout(Duration::from_secs(2))
            .build();
        let body = agent
            .get("http://127.0.0.1:8090/healthz")
            .call()
            .ok()?
            .into_string()
            .ok()?;
        reported_mode(&body)
    })
    .await
    .ok()
    .flatten()
}

fn gpu_root_candidates(dir: &std::path::Path, data: Option<&std::path::Path>, dev: bool) -> Vec<PathBuf> {
    if dev {
        return vec![dir.to_owned()];
    }
    let mut roots = Vec::new();
    if let Some(data) = data {
        roots.push(data.join("gpu"));
    }
    roots.push(dir.to_owned());
    roots
}

fn gpu_roots(dir: &std::path::Path) -> Vec<PathBuf> {
    gpu_root_candidates(dir, data_dir().as_deref(), is_dev_tree(dir))
}

fn installed_gpu_root(
    roots: &[PathBuf],
    mut installed_at: impl FnMut(&std::path::Path) -> bool,
) -> Option<PathBuf> {
    roots.iter().find(|root| installed_at(root)).cloned()
}

fn gpu_assets_installed(root: &std::path::Path) -> bool {
    let snapshots = root.join(".hf/hub/models--OpenMuQ--MuQ-MuLan-large/snapshots");
    root.join("embedder/.venv-gpu/torch").is_dir()
        && std::fs::read_dir(snapshots).is_ok_and(|items| {
            items.flatten().any(|item| {
                item.path().join("config.json").is_file()
                    && item
                        .path()
                        .join("pytorch_model.bin")
                        .metadata()
                        .is_ok_and(|m| m.is_file() && m.len() >= 1_000_000_000)
            })
        })
}

fn gpu_installed(dir: &std::path::Path) -> bool {
    installed_gpu_root(&gpu_roots(dir), gpu_assets_installed).is_some()
}

#[tauri::command]
fn set_analysis_mode(mode: String) -> Result<(), String> {
    let dir = project_dir().ok_or("Папка приложения не найдена")?;
    match mode.as_str() {
        "onnx" => (),
        "torch" if gpu_installed(&dir) => (),
        "torch" => return Err("Сначала установите модуль видеокарты и модель".into()),
        _ => return Err("Неизвестный режим анализа".into()),
    }
    let data = data_dir().ok_or("Не найдена папка настроек")?;
    std::fs::create_dir_all(&data)
        .and_then(|_| std::fs::write(data.join("analysis-mode"), mode))
        .map_err(|e| format!("Не удалось сохранить режим анализа: {e}"))
}

fn startup_backend(mode: &str, installed: bool) -> &'static str {
    // auto проверит CUDA; принудительный torch отключил бы возврат на CPU.
    if mode == "torch" && installed {
        "auto"
    } else {
        "onnx"
    }
}

/// Сначала собранный `mango-embedder.exe` (в нём ONNX и Python, torch не нужен),
/// иначе — uvicorn из embedder/.venv, как в дереве разработчика.
/** Защита от параллельной загрузки модели: стартовый запуск и ручной повтор делят один гейт. */
struct ModelJobGate(std::sync::atomic::AtomicBool);

impl ModelJobGate {
    const fn new() -> Self {
        Self(std::sync::atomic::AtomicBool::new(false))
    }

    fn is_busy(&self) -> bool {
        self.0.load(std::sync::atomic::Ordering::SeqCst)
    }

    fn try_acquire(&self) -> Option<ModelJobGuard<'_>> {
        if self.0.swap(true, std::sync::atomic::Ordering::SeqCst) {
            None
        } else {
            Some(ModelJobGuard(self))
        }
    }
}

struct ModelJobGuard<'a>(&'a ModelJobGate);

impl Drop for ModelJobGuard<'_> {
    fn drop(&mut self) {
        self.0.0.store(false, std::sync::atomic::Ordering::SeqCst);
    }
}

static EMBEDDER_MODEL_GATE: ModelJobGate = ModelJobGate::new();

/// Ручной повтор подготовки модели рекомендаций из баннера — без перезапуска Mango.
#[tauri::command]
fn retry_embedder_model() -> Result<(), String> {
    if EMBEDDER_MODEL_GATE.is_busy() {
        return Err("Загрузка модели рекомендаций уже идёт".to_string());
    }
    if port_up(8090) && probe_service(8090, "/healthz", "state", false) {
        service_state("embedder", "ok", "уже запущен");
        return Ok(());
    }
    ensure_embedder();
    Ok(())
}

#[cfg(test)]
mod embedder_retry_tests {
    #[test]
    fn model_job_gate_blocks_parallel_retry_and_releases_on_drop() {
        let gate = super::ModelJobGate::new();
        let first = gate.try_acquire().expect("первая загрузка занимает гейт");
        assert!(gate.is_busy());
        assert!(gate.try_acquire().is_none(), "параллельный ручной повтор не должен стартовать");
        drop(first);
        assert!(!gate.is_busy(), "гейт освобождается при drop guard-а");
        let _second = gate.try_acquire().expect("после завершения повтор снова разрешён");
    }
}

fn ensure_embedder() {
    if port_up(8090) {
        if probe_service(8090, "/healthz", "state", false) {
            service_state("embedder", "ok", "уже запущен");
        } else {
            service_state("embedder", "foreign", "порт 8090 занят другой программой");
        }
        return;
    }
    let Some(dir) = project_dir() else {
        log("embedder: project dir not found");
        return;
    };
    let bundled = embedder_bin(&dir);
    let py = dir
        .join("embedder")
        .join(".venv")
        .join("Scripts")
        .join("python.exe");
    if bundled.is_none() && !py.is_file() {
        log("embedder: ни бандла, ни python.exe");
        service_state("embedder", "missing", "в поставке нет эмбеддера");
        return;
    }
    let Some(gate_guard) = EMBEDDER_MODEL_GATE.try_acquire() else {
        return;
    };
    std::thread::spawn(move || {
        let legacy = dir.join("embedder/models");
        let Some(data) = data_dir() else {
            service_state("embedder", "missing", "папка данных не найдена");
            return;
        };
        let base_url = std::env::var("MANGO_MODEL_BASE_URL")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| {
                "https://github.com/bkmz214/mango/releases/download/model-v1".to_string()
            });
        let mut last_pct = -1i32;
        let models = match model_store::ensure(
            Some(&legacy),
            &data,
            &base_url,
            &mut |done, total| {
                let pct = if total > 0 {
                    (done.saturating_mul(100) / total) as i32
                } else {
                    100
                };
                if pct != last_pct {
                    last_pct = pct;
                    service_state("embedder", "downloading", &format!("модель рекомендаций: {pct}%"));
                }
            },
        ) {
            Ok(path) => path,
            Err(e) => {
                log(&format!("embedder: модель рекомендаций недоступна ({e})"));
                let hint = model_store::retry_hint(&e);
                service_state("embedder", "missing", &hint);
                return;
            }
        };
        drop(gate_guard);
        // Если другой эмбеддер поднялся, пока готовили модель — второй не нужен.
        if port_up(8090) {
            service_state("embedder", "ok", "уже запущен");
            return;
        }
        spawn_logged(8090, "embedder", || {
            let mut cmd = match &bundled {
                Some(exe) => {
                    log(&format!("embedder: бандл {}", exe.display()));
                    let mut c = std::process::Command::new(exe);
                    c.env("EMBEDDER_MODELS", &models);
                    // Кэш НЕ здесь: раньше он задавался рядом с exe, а ниже
                    // перезаписывался на data_dir — то есть первая строка была
                    // мёртвой. Оставляем только рабочую ветку (ниже), чтобы не
                    // было двух источников правды.
                    c.env("EMBEDDER_PORT", "8090");
                    c
                }
                None => {
                    log("embedder: бандла нет, запускаю uvicorn из .venv");
                    let mut c = std::process::Command::new(&py);
                    c.args([
                        "-u",
                        "-m",
                        "uvicorn",
                        "server:app",
                        "--app-dir",
                        "embedder",
                        "--host",
                        "127.0.0.1",
                        "--port",
                        "8090",
                    ]);
                    c.env("EMBEDDER_MODELS", &models);
                    c
                }
            };
            cmd.current_dir(&dir)
                // Потоки ONNX: половина ядер, но не больше 8 — та же формула, что
                // в embed_threads() (embedder/server.py) и tools/hardware.mjs.
                // Без этого эмбеддер брал 2 потока из 16, и засев шёл втрое
                // медленнее того, что мастер обещает в ETA.
                .env("EMBEDDER_THREADS", embedder_threads().to_string());
            // Упакованный эмбеддер находится в embedder/, а FFmpeg — в bin/.
            if cfg!(windows) && std::env::var_os("FFMPEG").is_none_or(|v| v.is_empty()) {
                let ffmpeg = dir.join("bin").join("ffmpeg.exe");
                if ffmpeg.is_file() {
                    cmd.env("FFMPEG", ffmpeg);
                }
            }
            let mode = data_dir()
                .and_then(|d| std::fs::read_to_string(d.join("analysis-mode")).ok())
                .unwrap_or_default();
            let gpu_root = installed_gpu_root(&gpu_roots(&dir), gpu_assets_installed);
            let backend = startup_backend(&mode, mode == "torch" && gpu_root.is_some());
            cmd.env("EMBEDDER_BACKEND", backend);
            if backend == "auto" {
                // Совпадает с hardware.gpuDir() и py-bootstrap.hfHome() в Hub.
                let root = gpu_root.unwrap_or_else(|| dir.clone());
                let hf = root.join(".hf");
                let gpu = root.join("embedder/.venv-gpu");
                cmd.env("EMBEDDER_GPU_DIR", gpu)
                    .env("HF_HOME", &hf)
                    .env("HF_HUB_CACHE", hf.join("hub"));
            }
            match data_dir() {
                Some(d) => {
                    cmd.env("EMBEDDER_CACHE", d.join("tmp").join("embed-cache"));
                }
                None => {
                    let tmp = std::env::temp_dir().join("MangoMusic");
                    cmd.env("EMBEDDER_CACHE", tmp.join("embed-cache"));
                }
            }
            cmd
        });
    });
}

// Только побайтовое совпадение позволяет повторно использовать исполняемый файл.
fn sync_runtime(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<bool> {
    use std::io::Read;
    let mut source = std::fs::File::open(src)?;
    if let Ok(mut existing) = std::fs::File::open(dst) {
        if existing.metadata()?.len() == source.metadata()?.len() {
            let mut a = vec![0; 128 * 1024];
            let mut b = vec![0; a.len()];
            loop {
                let n = source.read(&mut a)?;
                if n == 0 {
                    return Ok(false);
                }
                existing.read_exact(&mut b[..n])?;
                if a[..n] != b[..n] {
                    break;
                }
            }
        }
    }
    std::fs::copy(src, dst)?;
    Ok(true)
}

// Бюджет анализа также используется для оценки времени в tools/hardware.mjs.
fn analysis_threads(cores: usize) -> usize {
    (cores / 4).clamp(2, 8)
}

fn embedder_threads() -> usize {
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2);
    analysis_threads(cores)
}

/// Где лежит собранный эмбеддер: рядом с приложением или в build/embedder/.
fn embedder_bin(dir: &std::path::Path) -> Option<PathBuf> {
    let name = if cfg!(windows) {
        "mango-embedder.exe"
    } else {
        "mango-embedder"
    };
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join(name));
            candidates.push(parent.join("embedder").join(name));
        }
    }
    candidates.push(
        dir.join("build")
            .join("embedder")
            .join("mango-embedder")
            .join(name),
    );
    candidates.push(dir.join("embedder").join(name));
    candidates.into_iter().find(|p| p.is_file())
}

/// Общий HTTP-агент на процесс: соединения переиспользуются (keep-alive),
/// TLS-сессия не поднимается заново на каждый запрос к хабу/Navidrome.
fn http_agent() -> &'static ureq::Agent {
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    AGENT.get_or_init(|| ureq::AgentBuilder::new().timeout(Duration::from_secs(25)).build())
}

fn http_get(url: String) -> Result<String, String> {
    match http_agent().get(&url).timeout(Duration::from_secs(25)).call() {
        Ok(resp) => resp.into_string().map_err(|e| e.to_string()),
        Err(ureq::Error::Status(code, resp)) => Ok(resp
            .into_string()
            .unwrap_or_else(|_| format!("{{\"error\":\"http {code}\"}}"))),
        Err(e) => Err(e.to_string()),
    }
}

fn validate_local_service_url(url: &str, port: u16, path_prefix: &str) -> Result<(), String> {
    let parsed = tauri::Url::parse(url).map_err(|_| "некорректный URL".to_string())?;
    let host = parsed.host_str().unwrap_or_default();
    let local = matches!(host, "127.0.0.1" | "localhost" | "::1")
        && parsed.scheme() == "http"
        && parsed.port_or_known_default() == Some(port)
        && parsed.path().starts_with(path_prefix)
        && parsed.username().is_empty()
        && parsed.password().is_none()
        && parsed.fragment().is_none();
    if local { Ok(()) } else { Err("разрешены только локальные сервисы Mango".to_string()) }
}

#[cfg(test)]
mod local_service_url_tests {
    use super::validate_local_service_url;

    #[test]
    fn allows_only_expected_loopback_service() {
        assert!(validate_local_service_url("http://127.0.0.1:4540/health", 4540, "/").is_ok());
        assert!(validate_local_service_url("http://localhost:4533/rest/ping", 4533, "/rest/").is_ok());
    }

    #[test]
    fn rejects_remote_hosts_wrong_ports_and_credentials() {
        for url in [
            "https://example.com/",
            "http://127.0.0.1:4541/health",
            "http://127.0.0.1:4540.evil.example/health",
            "http://user:pass@127.0.0.1:4540/health",
            "http://127.0.0.1:4533/config",
        ] {
            assert!(validate_local_service_url(url, 4540, "/").is_err(), "{url}");
        }
    }
}

fn http_post(url: String, body: String) -> Result<String, String> {
    let res = http_agent().post(&url)
        .set("Content-Type", "application/json")
        .timeout(Duration::from_secs(30))
        .send_string(&body);
    match res {
        Ok(resp) => resp.into_string().map_err(|e| e.to_string()),
        Err(ureq::Error::Status(code, resp)) => Ok(resp
            .into_string()
            .unwrap_or_else(|_| format!("{{\"error\":\"http {code}\"}}"))),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
async fn nd_get(url: String) -> Result<String, String> {
    validate_local_service_url(&url, 4533, "/rest/")?;
    tauri::async_runtime::spawn_blocking(move || http_get(url))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn hub_get(url: String) -> Result<String, String> {
    validate_local_service_url(&url, 4540, "/")?;
    tauri::async_runtime::spawn_blocking(move || http_get(url))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn hub_post(url: String, body: String) -> Result<String, String> {
    validate_local_service_url(&url, 4540, "/")?;
    tauri::async_runtime::spawn_blocking(move || http_post(url, body))
        .await
        .map_err(|e| e.to_string())?
}

/// Системный диалог выбора папки. Возвращает путь или None, если отменили.
///
/// Своя команда вместо tauri-plugin-dialog: не тянет npm-пакет и лишнюю
/// capability, а нужен ровно один вызов — «где лежит музыка».
#[tauri::command]
async fn pick_folder(title: Option<String>) -> Result<Option<String>, String> {
    let title = title.unwrap_or_else(|| "Выбери папку с музыкой".into());
    // Диалог блокирующий и создаёт своё окно — с основного потока его звать нельзя.
    tauri::async_runtime::spawn_blocking(move || {
        let picked = rfd::FileDialog::new().set_title(&title).pick_folder();
        picked.map(|p| p.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())
}

/// Сохраняет загруженный с ПК файл в библиотеку.
#[tauri::command]
fn save_audio(name: String, data: String) -> Result<String, String> {
    use base64::Engine;
    let payload = data.split(',').last().unwrap_or(&data);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|e| e.to_string())?;
    let Some(data) = data_dir() else {
        return Err("data dir not found".into());
    };
    let target_dir = library_dir(&data).join("Import");
    std::fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;
    let safe_name = name.replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "_");
    let path = target_dir.join(safe_name);
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]

/// Чем кончилась попытка взять порт-замок.
enum InstanceLock {
    /// Замок наш: слушаем повторные запуски ярлыка.
    Acquired(std::net::TcpListener),
    /// Порт держит наше же приложение — будим его и выходим.
    OtherInstance,
    /// Порт занят чужой программой. Работаем без замка: иначе двойной клик
    /// по ярлыку молча ничего не делает.
    ForeignPort,
}

/// Спрашивает владельца порта, наш он или чужой.
/// Some(()) — ответил наш протокол, None — чужой или никто.
fn probe_existing() -> Option<()> {
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], 46731));
    let mut s = std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(600)).ok()?;
    let _ = s.set_read_timeout(Some(Duration::from_millis(600)));
    let _ = s.set_write_timeout(Some(Duration::from_millis(600)));
    s.write_all(b"show\n").ok()?;
    let mut buf = [0u8; 6];
    s.read_exact(&mut buf).ok()?;
    (&buf == b"mango\n").then_some(())
}

/// Не даём запустить второй экземпляр: WebView2 не может открыть ту же папку данных.
fn single_instance_guard() -> InstanceLock {
    for attempt in 1..=3u32 {
        if let Ok(l) = std::net::TcpListener::bind(("127.0.0.1", 46731)) {
            return InstanceLock::Acquired(l);
        }
        if probe_existing().is_some() {
            return InstanceLock::OtherInstance;
        }
        if attempt < 3 {
            // Порт мог освободиться: у прошлого экземпляра TIME_WAIT.
            std::thread::sleep(Duration::from_millis(300));
        }
    }
    InstanceLock::ForeignPort
}

fn shazam_song_url(id: u64, name: &str) -> tauri::Url {
    let mut url = tauri::Url::parse(&format!("https://www.shazam.com/song/{id}/")).unwrap();
    let slug = name.split_whitespace().collect::<Vec<_>>().join("-");
    url.path_segments_mut().unwrap().pop_if_empty().push(&slug);
    url
}

#[cfg(test)]
#[test]
fn shazam_song_path() {
    let url = shazam_song_url(1884288526, "снег x mylancore");
    assert_eq!(
        url.as_str(),
        "https://www.shazam.com/song/1884288526/%D1%81%D0%BD%D0%B5%D0%B3-x-mylancore"
    );
    assert_eq!(
        shazam_song_url(42, "  One   Two ").path(),
        "/song/42/One-Two"
    );
    assert_eq!(shazam_song_url(42, "A/B").path(), "/song/42/A%2FB");
}

#[cfg(test)]
#[test]
#[ignore = "requires live Apple and Shazam services"]
fn shazam_live_mylancore() {
    tauri::async_runtime::block_on(async {
        let results = artist_catalog(
            "SXLSH снег x mylancore".into(),
            None,
            0,
            Some("appleLyrics".into()),
            None,
        )
        .await
        .unwrap();
        let apple: serde_json::Value = serde_json::from_str(&results).unwrap();
        let hit = apple["results"]
            .as_array()
            .unwrap()
            .iter()
            .find(|h| h["trackId"] == 1884288526_u64)
            .unwrap();
        assert_eq!(hit["trackName"], "снег x mylancore");
        let raw = artist_catalog(
            hit["trackName"].as_str().unwrap().into(),
            hit["trackId"].as_u64(),
            0,
            Some("shazamLyrics".into()),
            None,
        )
        .await
        .unwrap();
        let record: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(record["name"], hit["trackName"]);
        let text = record["recordingOf"]["lyrics"]["text"]
            .as_str()
            .unwrap()
            .trim();
        assert!(!text.is_empty());
        println!(
            "Matched Apple 1884288526, Shazam lyrics characters: {}",
            text.chars().count()
        );
    });
}

#[tauri::command]
async fn artist_catalog(
    name: String,
    artist: Option<u64>,
    offset: u32,
    section: Option<String>,
    title: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let req = match (section.as_deref(), artist) {
            (Some("appleLyrics"), None) => {
                http_agent().get("https://itunes.apple.com/search?entity=song&limit=8")
                    .query("term", &name)
            }
            (Some("shazamLyrics"), Some(id)) => {
                let url = shazam_song_url(id, &name);
                let html = http_agent().get(url.as_str())
                    .timeout(std::time::Duration::from_secs(6))
                    .call()
                    .map_err(|_| "Нет страницы песни")?
                    .into_string()
                    .map_err(|_| "Ошибка чтения страницы")?;
                for part in html.split("<script type=\"application/ld+json\">").skip(1) {
                    if let Some((json, _)) = part.split_once("</script>") {
                        if let Ok(record) = serde_json::from_str::<serde_json::Value>(json) {
                            if record["@type"] == "MusicRecording"
                                && record.pointer("/recordingOf/lyrics/text").is_some()
                            {
                                return Ok(json.to_owned());
                            }
                        }
                    }
                }
                return Ok("null".into());
            }
            (Some("playlists"), None) => {
                http_agent().get("https://api.deezer.com/search/playlist?limit=8").query("q", &name)
            }
            (Some("playlistTracks"), Some(id)) => http_agent().get(&format!(
                "https://api.deezer.com/playlist/{id}/tracks?limit=100&index={offset}"
            )),
            (Some("credits"), Some(id)) => http_agent().get(&format!("https://api.deezer.com/track/{id}")),
            (Some("albums"), Some(id)) => http_agent().get(&format!(
                "https://api.deezer.com/artist/{id}/albums?limit=50&index={offset}"
            )),
            (Some("tracks"), Some(id)) => http_agent().get(&format!(
                "https://api.deezer.com/album/{id}/tracks?limit=50&index={offset}"
            )),
            (Some("lyrics"), _) => http_agent().get("https://lrclib.net/api/search")
                .query("track_name", &title.unwrap_or_default())
                .query("artist_name", &name),
            (_, Some(id)) => http_agent().get(&format!(
                "https://api.deezer.com/artist/{id}/top?limit=50&index={offset}"
            )),
            (_, None) => http_agent().get("https://api.deezer.com/search/artist").query("q", &name),
        };
        req.timeout(std::time::Duration::from_secs(6))
            .call()
            .map_err(|_| String::from("Каталог недоступен"))?
            .into_string()
            .map_err(|_| String::from("Ошибка ответа каталога"))
    })
    .await
    .map_err(|_| String::from("Ошибка загрузки артиста"))?
}

pub mod profile_archive;
#[cfg(windows)]
mod test_mode;

#[tauri::command]
fn installed_build(app: tauri::AppHandle) -> serde_json::Value {
    serde_json::json!({
        "updatesEnabled": configured_update_source().is_some(),
        "rollback": update_safety::info(&app.package_info().version.to_string()),
        "version": app.package_info().version.to_string(),
        "platform": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
    })
}

#[tauri::command]
async fn measure_profile_audio(
    downloads: Vec<profile_archive::profile_audio::Download>,
) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = library_dir(&data_dir().ok_or("Не найдена папка профиля")?);
        profile_archive::profile_audio::measure(&root, &downloads).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn export_profile_archive(
    web: String,
    hub: String,
    downloads: Option<Vec<profile_archive::profile_audio::Download>>,
    audio_bytes: Option<u64>,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_secs();
        let Some(path) = rfd::FileDialog::new()
            .set_title("Сохранить копию профиля Mango Music")
            .set_file_name(format!("Mango-{stamp}.mango"))
            .add_filter("Профиль Mango", &["mango"])
            .save_file()
        else {
            return Ok(false);
        };
        if !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("mango"))
        {
            return Err("Выберите файл .mango".to_owned());
        }
        let result = match (downloads, audio_bytes) {
            (None, None) => profile_archive::export_profile(&path, web.as_bytes(), hub.as_bytes()),
            (Some(items), Some(size)) if !items.is_empty() && size > 0 => {
                let root = library_dir(&data_dir().ok_or("Не найдена папка профиля")?);
                profile_archive::export_with_audio(
                    &path,
                    web.as_bytes(),
                    hub.as_bytes(),
                    &root,
                    &items,
                    size,
                )
            }
            _ => return Err("Повторите проверку скачанной музыки".to_owned()),
        };
        result.map(|_| true).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Default)]
struct SelectedProfile(std::sync::Mutex<Option<(PathBuf, String)>>);

#[tauri::command]
async fn inspect_profile_archive(
    selected: tauri::State<'_, SelectedProfile>,
) -> Result<Option<profile_archive::ArchiveSummary>, String> {
    *selected.0.lock().map_err(|_| "Ошибка выбора архива")? = None;
    let result = tauri::async_runtime::spawn_blocking(|| {
        let Some(path) = rfd::FileDialog::new()
            .set_title("Проверить резервную копию Mango Music")
            .add_filter("Профиль Mango", &["mango"])
            .pick_file()
        else {
            return Ok(None);
        };
        profile_archive::inspect_archive(&path)
            .map(|snapshot| Some((path, snapshot.summary)))
            .map_err(|_| "Не удалось прочитать архив".to_owned())
    })
    .await
    .map_err(|_| "Не удалось завершить проверку".to_owned())??;
    let Some((path, summary)) = result else {
        return Ok(None);
    };
    *selected.0.lock().map_err(|_| "Ошибка выбора архива")? =
        Some((path, summary.fingerprint.clone()));
    Ok(Some(summary))
}

#[tauri::command]
async fn prepare_profile_restore(
    selected: tauri::State<'_, SelectedProfile>,
    fingerprint: String,
    web: String,
    hub: String,
    expected_hub: String,
    include_audio: Option<bool>,
) -> Result<
    (
        String,
        String,
        String,
        String,
        Vec<profile_archive::profile_audio::Download>,
    ),
    String,
> {
    let (path, expected) = selected
        .0
        .lock()
        .map_err(|_| "Ошибка выбора архива")?
        .take()
        .ok_or("Сначала выберите архив")?;
    if expected != fingerprint {
        return Err("Выбран другой архив".to_owned());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let snapshot = if include_audio == Some(true) {
            let incoming = profile_archive::inspect_archive(&path).map_err(|e| e.to_string())?;
            if incoming.summary.fingerprint != expected || incoming.summary.audio_count == 0 {
                return Err("Архив изменился после проверки".to_owned());
            }
            incoming
        } else {
            profile_archive::prepare_restore(&path, &expected).map_err(|e| e.to_string())?
        };
        let data = data_dir().ok_or("Не найдена папка профиля")?;
        let dir = data.join("restore-backups");
        let expected: serde_json::Value =
            serde_json::from_str(&expected_hub).map_err(|e| e.to_string())?;
        if !expected.is_object() {
            return Err("Не удалось проверить снимок Hub".to_owned());
        }
        let copy = profile_archive::safety_copy(&dir, web.as_bytes(), hub.as_bytes())
            .map_err(|e| e.to_string())?;
        let downloads = if snapshot.summary.audio_count > 0 {
            #[cfg(windows)]
            {
                profile_archive::restore_downloads(&path, &fingerprint, &library_dir(&data))
                    .map_err(|e| e.to_string())?
            }
            #[cfg(not(windows))]
            {
                return Err("Импорт музыки доступен только в Windows".to_owned());
            }
        } else {
            Vec::new()
        };
        let grant = profile_archive::stage_restore(&data, expected_hub.as_bytes(), &snapshot.hub)
            .map_err(|e| e.to_string())?;
        Ok((
            String::from_utf8(snapshot.web).map_err(|e| e.to_string())?,
            String::from_utf8(snapshot.hub).map_err(|e| e.to_string())?,
            copy.display().to_string(),
            grant,
            downloads,
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn run() {
    if std::env::args_os().skip(1).any(|arg| arg == "--test-mode") {
        #[cfg(windows)]
        if test_mode::run().is_ok() {
            return;
        }
        std::process::exit(2);
    }
    let lp = log_path();
    std::panic::set_hook(Box::new(move |info| {
        if let Some(ref p) = lp {
            if let Ok(mut f) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(p)
            {
                let _ = writeln!(f, "PANIC: {info}");
            }
        }
    }));

    log("--- start ---");

    let instance = match single_instance_guard() {
        InstanceLock::Acquired(l) => Some(l),
        InstanceLock::OtherInstance => {
            log("another instance is running — окно первого показано");
            return;
        }
        InstanceLock::ForeignPort => {
            log("порт 46731 занят чужой программой — стартую без замка");
            None
        }
    };

    if update_safety::recovery_requested(std::env::args_os().skip(1)) {
        if instance.is_none() {
            return;
        }
        // No WebView, tray, library or background services are needed to restore a package.
        let result = tauri::Builder::default()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(tauri::generate_context!());
        if let Ok(app) = result {
            update_safety::recover(app.handle());
        }
        return;
    }

    let res = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(SelectedProfile::default())
        .manage(MangoUpdates::default())
        .invoke_handler(tauri::generate_handler![open_yandex_login, nd_get, hub_get, hub_post, save_audio, pick_folder, artist_catalog, get_analysis_mode, set_analysis_mode, installed_build,
            check_mango_update, prepare_mango_update, discard_mango_update, snapshot_mango_update, install_mango_update,
            rollback_mango_update, remove_mango_rollback, confirm_mango_update,
            inspect_profile_archive, measure_profile_audio, export_profile_archive, prepare_profile_restore, retry_embedder_model])
        .setup(move |app| {
            #[cfg(windows)]
            if let Some(data) = data_dir() {
                if update_safety::restore_pending(&data, &app.package_info().version.to_string()).is_err() {
                    rfd::MessageDialog::new().set_title("Mango Music")
                        .set_description("Не удалось безопасно восстановить библиотеку после обновления. Закройте Mango и Navidrome и повторите запуск. Если ошибка повторится, сохраните папку данных для восстановления.")
                        .show();
                    app.handle().exit(1);
                    return Ok(());
                }
            }
            start_services([ensure_server, ensure_hub, ensure_embedder]);
            if let Some(l) = instance {
                watch_second_launch(app.handle().clone(), l);
            }
            let mut tried: Vec<std::path::PathBuf> = Vec::new();
            // Рядом с exe — только в дереве разработчика. В установленном
            // приложении это Program Files: писать туда нельзя, а созданный
            // там data/ ещё и перетянул бы на себя все данные пользователя.
            let dev = std::env::current_exe()
                .ok()
                .and_then(|e| e.parent().map(|d| d.to_path_buf()))
                .map(|d| is_dev_tree(&d))
                .unwrap_or(false);
            if dev {
                if let Ok(exe) = std::env::current_exe() {
                    // Подпапка webview: иначе профиль WebView2 (EBWebView) ложится
                    // прямо в data/ и путается с данными приложения.
                    if let Some(dir) = exe.parent() { tried.push(dir.join("data").join("webview")) }
                }
            }
            if let Some(d) = pick_data_dir(app) { tried.push(d) }
            tried.push(std::env::temp_dir().join("MangoMusic-webview"));

            let mut built = false;
            for (i, d) in tried.iter().enumerate() {
                let _ = std::fs::create_dir_all(d);
                let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("Mango Music")
                    .inner_size(1320.0, 860.0)
                    .min_inner_size(980.0, 640.0)
                    .transparent(true)
                    .theme(Some(tauri::Theme::Dark));
                #[cfg(target_os = "windows")]
                {
                    // Unlike a transparent WindowConfig, the programmatic builder does not
                    // initialize Tao's background brush, leaving the old white surface on resize.
                    builder = builder
                        .background_color(tauri::webview::Color(0, 0, 0, 0))
                        .data_directory(d.clone());
                }
                match builder.build() {
                    Ok(_) => {
                        log(&format!("setup: window ok (data dir {i}: {d:?})"));
                        built = true;
                        break;
                    }
                    Err(e) => log(&format!("setup: window ERR on dir {i} {d:?}: {e}")),
                }
            }
            if !built {
                log("setup: all data dirs failed");
            } else if let Err(e) = build_tray(app.handle()) {
                log(&format!("tray: ERR {e}"));
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // При уходе в трей останавливаем плеер, оставляя сервисы каталога.
                if window.label() == "main" && tray_ready(window.app_handle()) {
                    api.prevent_close();
                    if let Some(main) = window.app_handle().get_webview_window("main") {
                        if main.eval("window.dispatchEvent(new Event('mango:tray-pause'))").is_err() {
                            log("tray: не удалось отправить паузу, оставляю окно открытым");
                            return;
                        }
                        if main.hide().is_err() {
                            let _ = main.eval("window.dispatchEvent(new Event('mango:tray-show'))");
                            return;
                        }
                        hint_once();
                    }
                    log("window: скрыто в трей");
                } else {
                    log("window: трея нет — закрываюсь по-настоящему");
                    kill_children();
                }
            }
        })
        .run(tauri::generate_context!());

    if let Err(e) = res {
        log(&format!("RUN ERROR: {e}"));
    }
    log("--- exit ---");
}

fn start_services(services: [fn(); 3]) {
    let [server, hub, embedder] = services;
    // Hub reads config once. Finish provisioning before letting it start.
    std::thread::spawn(move || {
        server();
        hub();
    });
    std::thread::spawn(move || {
        // Даём окну и библиотеке фору, не блокируя их запуск.
        std::thread::sleep(Duration::from_millis(1500));
        embedder();
    });
}

#[cfg(test)]
mod startup_tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn runtime_copy_skips_identical_bytes_only() {
        let dir = std::env::temp_dir().join(format!("mango-copy-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        let src = dir.join("source");
        let dst = dir.join("runtime");
        std::fs::write(&src, b"abcd").unwrap();
        assert!(sync_runtime(&src, &dst).unwrap());
        assert!(!sync_runtime(&src, &dst).unwrap());
        std::fs::write(&dst, b"abce").unwrap();
        assert!(sync_runtime(&src, &dst).unwrap());
        assert_eq!(std::fs::read(&dst).unwrap(), b"abcd");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn analysis_budget_leaves_cpu_for_playback() {
        assert_eq!(analysis_threads(16), 4);
        assert_eq!(analysis_threads(64), 8);
        assert_eq!(analysis_threads(4), 2);
    }
    use std::time::Instant;

    #[test]
    fn analysis_mode_follows_service_not_preference() {
        assert_eq!(
            reported_mode(r#"{"state":"ok","backend":"onnx"}"#),
            Some("onnx")
        );
        assert_eq!(
            reported_mode(r#"{"state":"ok","backend":"torch","device":"cuda"}"#),
            Some("torch")
        );
        assert_eq!(
            reported_mode(r#"{"state":"error","backend":"torch"}"#),
            None
        );
        assert_eq!(reported_mode("not a service"), None);
        assert_eq!(startup_backend("torch", true), "auto");
        assert_eq!(startup_backend("torch", false), "onnx");
        assert_eq!(startup_backend("onnx", true), "onnx");
        assert_eq!(startup_backend("", true), "onnx");
    }

    #[test]
    fn gpu_root_candidates_prioritize_persistent_data_and_keep_legacy_fallback() {
        let install = PathBuf::from("install");
        let data = PathBuf::from("profile/data");
        assert_eq!(
            gpu_root_candidates(&install, Some(&data), false),
            vec![data.join("gpu"), install]
        );
    }

    #[test]
    fn gpu_root_candidates_keep_dev_assets_in_project_root() {
        let project = PathBuf::from("project");
        let data = PathBuf::from("project/data");
        assert_eq!(
            gpu_root_candidates(&project, Some(&data), true),
            vec![project]
        );
    }

    #[test]
    fn gpu_startup_uses_legacy_root_when_persistent_gpu_assets_are_absent() {
        let roots = vec![PathBuf::from("profile/data/gpu"), PathBuf::from("install")];
        let selected = installed_gpu_root(&roots, |root| root == PathBuf::from("install"));
        assert_eq!(selected, Some(PathBuf::from("install")));
    }

    #[test]
    fn slow_probes_do_not_block_window_setup() {
        static FINISHED: AtomicUsize = AtomicUsize::new(0);
        fn probe() {
            std::thread::sleep(Duration::from_millis(150));
            FINISHED.fetch_add(1, Ordering::SeqCst);
        }
        let now = Instant::now();
        start_services([probe, probe, || {
            assert!(
                FINISHED.load(Ordering::SeqCst) >= 2,
                "analysis must not compete with startup"
            );
            probe();
        }]);
        eprintln!("setup dispatch: {:?}", now.elapsed());
        assert_eq!(FINISHED.load(Ordering::SeqCst), 0);
        while FINISHED.load(Ordering::SeqCst) < 3 {
            assert!(now.elapsed() < Duration::from_secs(3));
            std::thread::sleep(Duration::from_millis(5));
        }
        eprintln!("all probes: {:?}", now.elapsed());
    }
}
#[tauri::command]
fn open_yandex_login(url: String) -> Result<(), String> {
    // Accept only known device-login pages, without credentials or extra URL parameters.
    if !matches!(url.as_str(), "https://ya.ru/device" | "https://yandex.ru/device" | "https://www.yandex.ru/device") {
        return Err("Unsupported Yandex login address".into());
    }
    #[cfg(windows)]
    {
        use std::ptr::{null, null_mut};
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let url: Vec<u16> = url.encode_utf16().chain([0]).collect();
        let result = unsafe { ShellExecuteW(null_mut(), null(), url.as_ptr(), null(), null(), SW_SHOWNORMAL) };
        if result as isize > 32 {
            return Ok(());
        }
    }
    Err("Could not open the default browser".into())
}
