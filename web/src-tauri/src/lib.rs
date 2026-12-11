use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::time::Duration;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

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
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use std::sync::OnceLock;

    static JOB: OnceLock<usize> = OnceLock::new();
    let job = *JOB.get_or_init(|| {
        unsafe {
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
        }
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
static CHILD_PIDS: std::sync::Mutex<Vec<u32>> = std::sync::Mutex::new(Vec::new());

/// Трей поднялся. Если нет — крестик обязан закрывать по-настоящему,
/// иначе окно не вернуть и останется только диспетчер задач.
static TRAY_READY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn remember_pid(pid: u32) {
    if let Ok(mut v) = CHILD_PIDS.lock() {
        v.push(pid);
    }
}

/// Гасит поднятые нами сервисы. То, что человек запустил руками, не трогаем:
/// этих PID у нас нет.
fn kill_children() {
    let pids: Vec<u32> = match CHILD_PIDS.lock() {
        Ok(v) => v.clone(),
        Err(_) => return,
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

/// Один раз на профиль объясняет, что крестик не выключает музыку.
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
                "Приложение свернулось в трей и продолжает работать: музыка и подготовка каталога не прерываются.\n\nОткрыть обратно — иконка в трее или ярлык на рабочем столе.\nВыйти полностью — меню иконки в трее, пункт «Выход».",
            )
            .set_level(rfd::MessageLevel::Info)
            .show();
    });
    let _ = std::fs::write(&flag, b"1");
}

/// Показать окно из трея или по повторному запуску ярлыка.
fn show_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Иконка в трее: «Открыть» и «Выход». Крестик окна приложение не закрывает.
fn build_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Открыть Mango Music", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut tray = TrayIconBuilder::with_id("main")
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
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    TRAY_READY.store(true, std::sync::atomic::Ordering::SeqCst);
    log("tray: иконка поставлена");
    Ok(())
}

/// Слушает повторный запуск ярлыка: свернутое в трей приложение снова показывается.
fn watch_second_launch(app: tauri::AppHandle, listener: std::net::TcpListener) {
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut s) = stream else { continue };
            let _ = s.set_read_timeout(Some(Duration::from_millis(300)));
            let mut buf = [0u8; 8];
            let _ = s.read(&mut buf);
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
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(p) {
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
        cmd.creation_flags(0x08000000);
        match cmd.spawn() {
            Ok(mut child) => {
                let pid = child.id();
                attach_to_job(&child);
                remember_pid(pid);
                log(&format!("{name}: spawned pid {pid} (try {attempt})"));
                if wait_port(port, 15) {
                    log(&format!("{name}: up on {port}"));
                    service_state(name, "ok", "");
                    return;
                }
                match child.try_wait() {
                    Ok(Some(st)) => {
                        log(&format!("{name}: exited before listening, code {:?}", st.code()))
                    }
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
        if probe_service(4533, "/rest/ping.view?u=&p=&v=1.16.1&c=Mango&f=json", "subsonic-response", true) {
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
    let _ = std::fs::copy(dir.join("navidrome.exe"), runtime.join("navidrome.exe"));
    let exe = runtime.join("navidrome.exe");
    if !exe.is_file() {
        log("server: navidrome.exe missing");
        service_state("navidrome", "missing", "в поставке нет navidrome.exe");
        return;
    }
    let Some((cfg, password)) = ensure_navidrome_toml(&dir, &data) else {
        log("server: navidrome.toml не записался");
        return;
    };
    // Готовая пустая база: Navidrome на чистой базе падает на миграции.
    ensure_navidrome_db(&dir, &data);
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
    let first = PathBuf::from(&home).join("Music").join("MangoLibrary");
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
fn ensure_navidrome_toml(root: &std::path::Path, data: &std::path::Path) -> Option<(PathBuf, String)> {
    // Готовый конфиг берём где он уже лежит: в дереве разработчика — в корне
    // проекта, у установленного приложения — в папке данных. Рядом с exe в
    // Program Files писать нельзя, поэтому новый файл создаётся в data.
    let existing = [root.join("navidrome.toml"), data.join("navidrome.toml")]
        .into_iter()
        .find(|p| p.is_file());
    if let Some(toml) = existing {
        // Конфиг уже есть: пароль должен лежать в config.json.
        let known = std::fs::read_to_string(data.join("config.json"))
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .and_then(|v| v.pointer("/navidrome/password").and_then(|x| x.as_str()).map(str::to_string))
            .unwrap_or_default();
        return Some((toml, known));
    }
    let toml = data.join("navidrome.toml");
    let cfg_file = data.join("config.json");
    let cfg: serde_json::Value = std::fs::read_to_string(&cfg_file)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(serde_json::json!({}));
    let pick = |ptr: &str| -> Option<String> {
        cfg.pointer(ptr)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    };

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
        None => (random_password(), true),
    };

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

    // Пароль и путь библиотеки нужны и приложению, и хабу. Пишем всегда:
    // пароль — чтобы /rest не отвечал 401, путь — чтобы хаб качал в ту же
    // папку, которую сканирует Navidrome. Чужие поля сохраняются как были.
    let mut next = cfg.clone();
    if !next.is_object() {
        next = serde_json::json!({});
    }
    if generated {
        next["navidrome"]["password"] = serde_json::Value::String(password.clone());
    }
    if next.pointer("/paths/library").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()).is_none() {
        next["paths"]["library"] = serde_json::Value::String(music.clone());
    }
    let _ = std::fs::create_dir_all(data);
    if let Ok(text) = serde_json::to_string_pretty(&next) {
        let _ = std::fs::write(&cfg_file, text);
    }
    Some((toml, password))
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

/// Случайный пароль администратора: 24 символа из [a-z0-9].
fn random_password() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let mut seed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x9E3779B97F4A7C15)
        ^ (std::process::id() as u64).wrapping_mul(0x2545F4914F6CDD1D);
    const ALPHABET: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";
    (0..24)
        .map(|_| {
            // xorshift64*: без внешних зависимостей, для пароля достаточно.
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            ALPHABET[(seed % ALPHABET.len() as u64) as usize] as char
        })
        .collect()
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
    let name = if cfg!(windows) { "mango-hub.exe" } else { "mango-hub" };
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
/// Сначала собранный `mango-embedder.exe` (в нём ONNX и Python, torch не нужен),
/// иначе — uvicorn из embedder/.venv, как в дереве разработчика.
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
    let py = dir.join("embedder").join(".venv").join("Scripts").join("python.exe");
    if bundled.is_none() && !py.is_file() {
        log("embedder: ни бандла, ни python.exe");
        service_state("embedder", "missing", "в поставке нет эмбеддера");
        return;
    }
    std::thread::spawn(move || {
        spawn_logged(8090, "embedder", || {
            let mut cmd = match &bundled {
                Some(exe) => {
                    log(&format!("embedder: бандл {}", exe.display()));
                    let mut c = std::process::Command::new(exe);
                    // Модель — рядом с приложением, а не внутри распакованного бандла.
                    c.env("EMBEDDER_MODELS", dir.join("embedder").join("models"));
                    // Кэш НЕ здесь: раньше он задавался рядом с exe, а ниже
                    // перезаписывался на data_dir — то есть первая строка была
                    // мёртвой. Оставляем только рабочую ветку (ниже), чтобы не
                    // было двух источников правды.
                    // auto, а не onnx: быстрый режим ставится кнопкой в настройках,
                    // и эмбеддер сам решает по факту CUDA и весов (pick_backend).
                    c.env("EMBEDDER_BACKEND", "auto");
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
                    c
                }
            };
            cmd.current_dir(&dir)
                // Потоки ONNX: половина ядер, но не больше 8 — та же формула, что
                // в embed_threads() (embedder/server.py) и tools/hardware.mjs.
                // Без этого эмбеддер брал 2 потока из 16, и засев шёл втрое
                // медленнее того, что мастер обещает в ETA.
                .env("EMBEDDER_THREADS", embedder_threads().to_string());
            // Веса и кэш — в папке данных, НЕ в папке установки: при обновлении
            // приложения она заменяется, и 1.1 ГБ модели качались заново.
            // Запись в %USERPROFILE%\.cache по-прежнему не трогаем.
            //
            // Если data_dir() недоступен, в папку приложения не откатываемся:
            // она может быть в Program Files, куда писать нельзя (то же правило,
            // что у pick_data_dir). Тогда берём %TEMP% — он записываем всегда.
            match data_dir() {
                Some(d) => {
                    cmd.env("HF_HOME", &d);
                    cmd.env("EMBEDDER_CACHE", d.join("tmp").join("embed-cache"));
                }
                None => {
                    let tmp = std::env::temp_dir().join("MangoMusic");
                    cmd.env("HF_HOME", &tmp);
                    cmd.env("EMBEDDER_CACHE", tmp.join("embed-cache"));
                }
            }
            cmd
        });
    });
}

/// Сколько потоков отдать ONNX-эмбеддеру.
///
/// Половина ядер, но не больше 8: инференсу больше не помогает, зато отбирает
/// CPU у плеера. Формула обязана совпадать с tools/hardware.mjs, иначе ETA
/// в мастере первого запуска врёт.
fn embedder_threads() -> usize {
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2);
    (cores / 2).clamp(2, 8)
}

/// Где лежит собранный эмбеддер: рядом с приложением или в build/embedder/.
fn embedder_bin(dir: &std::path::Path) -> Option<PathBuf> {
    let name = if cfg!(windows) { "mango-embedder.exe" } else { "mango-embedder" };
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.join(name));
            candidates.push(parent.join("embedder").join(name));
        }
    }
    candidates.push(dir.join("build").join("embedder").join("mango-embedder").join(name));
    candidates.push(dir.join("embedder").join(name));
    candidates.into_iter().find(|p| p.is_file())
}

fn http_get(url: String) -> Result<String, String> {
    match ureq::get(&url).timeout(Duration::from_secs(25)).call() {
        Ok(resp) => resp.into_string().map_err(|e| e.to_string()),
        Err(ureq::Error::Status(code, resp)) => Ok(resp.into_string().unwrap_or_else(|_| {
            format!("{{\"error\":\"http {code}\"}}")
        })),
        Err(e) => Err(e.to_string()),
    }
}

fn http_post(url: String, body: String) -> Result<String, String> {
    let res = ureq::post(&url)
        .set("Content-Type", "application/json")
        .timeout(Duration::from_secs(30))
        .send_string(&body);
    match res {
        Ok(resp) => resp.into_string().map_err(|e| e.to_string()),
        Err(ureq::Error::Status(code, resp)) => Ok(resp.into_string().unwrap_or_else(|_| {
            format!("{{\"error\":\"http {code}\"}}")
        })),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
async fn nd_get(url: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || http_get(url))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn hub_get(url: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || http_get(url))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn hub_post(url: String, body: String) -> Result<String, String> {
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
    let Some(data) = data_dir() else { return Err("data dir not found".into()) };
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
    let _ = s.write_all(b"show\n");
    let mut buf = [0u8; 16];
    let n = s.read(&mut buf).ok()?;
    if n >= 5 && &buf[..5] == b"mango" {
        Some(())
    } else {
        None
    }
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

pub fn run() {
    let lp = log_path();
    std::panic::set_hook(Box::new(move |info| {
        if let Some(ref p) = lp {
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(p) {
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

    let res = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![nd_get, hub_get, hub_post, save_audio, pick_folder])
        .setup(move |app| {
            ensure_server();
            ensure_hub();
            ensure_embedder();
            if let Err(e) = build_tray(app.handle()) {
                log(&format!("tray: ERR {e}"));
            }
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
                    .theme(Some(tauri::Theme::Dark));
                #[cfg(target_os = "windows")]
                {
                    builder = builder.data_directory(d.clone());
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
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Крестик не убивает приложение: музыка и засев живут в сервисах.
                if TRAY_READY.load(std::sync::atomic::Ordering::SeqCst) {
                    api.prevent_close();
                    hint_once();
                    let _ = window.hide();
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
