use std::io::Write;
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::time::Duration;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

fn log_path() -> Option<PathBuf> {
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

fn pick_data_dir(app: &tauri::App) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(p) = app.path().app_local_data_dir() {
        candidates.push(p);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("data"));
        }
    }
    candidates.push(std::env::temp_dir().join("MangoMusic"));
    for c in candidates {
        if std::fs::create_dir_all(&c).is_ok() {
            return Some(c);
        }
    }
    None
}

fn project_dir() -> Option<PathBuf> {
    let mut d = std::env::current_exe().ok()?.parent()?.to_path_buf();
    for _ in 0..8 {
        if d.join("navidrome.toml").is_file() {
            return Some(d);
        }
        match d.parent() {
            Some(p) => d = p.to_path_buf(),
            None => break,
        }
    }
    None
}

fn port_up(port: u16) -> bool {
    let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    TcpStream::connect_timeout(&addr, Duration::from_millis(400)).is_ok()
}

/// Файл для stdout/stderr сервиса: иначе причина падения не видна.
fn service_log(name: &str) -> Option<std::fs::File> {
    let dir = project_dir()?.join(".tmp");
    let _ = std::fs::create_dir_all(&dir);
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join(format!("{name}-app.log")))
        .ok()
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
                log(&format!("{name}: spawned pid {pid} (try {attempt})"));
                if wait_port(port, 15) {
                    log(&format!("{name}: up on {port}"));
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
}

/// Navidrome: поднимаем, если 4533 закрыт.
fn ensure_server() {
    if port_up(4533) {
        log("server: already running");
        return;
    }
    let Some(dir) = project_dir() else {
        log("server: project dir not found");
        return;
    };
    let _ = std::fs::create_dir_all(dir.join("data").join("tmp"));
    // Запуск из нейтральной папки: из папки проекта Navidrome не открывает базу.
    let runtime = std::env::var("LOCALAPPDATA")
        .map(|p| PathBuf::from(p).join("MangoMusic").join("runtime"))
        .unwrap_or_else(|_| dir.join("runtime"));
    let _ = std::fs::create_dir_all(&runtime);
    let _ = std::fs::copy(dir.join("navidrome.exe"), runtime.join("navidrome.exe"));
    let exe = runtime.join("navidrome.exe");
    if !exe.is_file() {
        log("server: navidrome.exe missing");
        return;
    }
    let cfg = dir.join("navidrome.toml");
    std::thread::spawn(move || {
        spawn_logged(4533, "navidrome", || {
            let mut cmd = std::process::Command::new(&exe);
            cmd.arg("--configfile").arg(&cfg).current_dir(&runtime);
            cmd
        });
    });
}

/// Hub (поиск/скачивание): порт 4540.
///
/// Сначала пробуем собранный `mango-hub.exe` — в нём самом лежит Node, и на
/// машине друга системный Node не нужен. Если бандла нет (дерево разработчика
/// без сборки), падаем обратно на `node tools/hub-server.mjs`.
fn ensure_hub() {
    if port_up(4540) {
        log("hub: already running");
        return;
    }
    let Some(dir) = project_dir() else { return };
    let bundled = hub_bin(&dir);
    let script = dir.join("tools").join("hub-server.mjs");
    if bundled.is_none() && !script.is_file() {
        log("hub: ни бандла, ни скрипта");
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
        log("embedder: already running");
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
        return;
    }
    std::thread::spawn(move || {
        spawn_logged(8090, "embedder", || {
            let mut cmd = match &bundled {
                Some(exe) => {
                    log(&format!("embedder: бандл {}", exe.display()));
                    let mut c = std::process::Command::new(exe);
                    // Модель и кэш — рядом с приложением, а не внутри распакованного бандла.
                    c.env("EMBEDDER_MODELS", dir.join("embedder").join("models"));
                    c.env("EMBEDDER_CACHE", dir.join("data").join("tmp").join("embed-cache"));
                    c.env("EMBEDDER_BACKEND", "onnx");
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
                // Веса кладём внутрь проекта: запись в %USERPROFILE%\.cache блокируется песочницей.
                .env("HF_HOME", dir.join(".hf"));
            cmd
        });
    });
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


/// Сохраняет загруженный с ПК файл в библиотеку.
#[tauri::command]
fn save_audio(name: String, data: String) -> Result<String, String> {
    use base64::Engine;
    let payload = data.split(',').last().unwrap_or(&data);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|e| e.to_string())?;
    let Some(dir) = project_dir() else { return Err("project dir not found".into()) };
    let target_dir = std::path::PathBuf::from("D:/Music/library/Import");
    std::fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;
    let safe_name = name.replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "_");
    let path = target_dir.join(safe_name);
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    let _ = dir;
    Ok(path.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]

/// Не даём запустить второй экземпляр: WebView2 не может открыть ту же папку данных.
fn single_instance_guard() -> Option<std::net::TcpListener> {
    match std::net::TcpListener::bind(("127.0.0.1", 46731)) {
        Ok(l) => Some(l),
        Err(_) => None,
    }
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

    let Some(_instance) = single_instance_guard() else {
        log("another instance is running — exit");
        return;
    };

    let res = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![nd_get, hub_get, hub_post, save_audio])
        .setup(|app| {
            ensure_server();
            ensure_hub();
            ensure_embedder();
            let mut tried: Vec<std::path::PathBuf> = Vec::new();
            if let Ok(exe) = std::env::current_exe() {
                if let Some(dir) = exe.parent() { tried.push(dir.join("data")) }
            }
            if let Some(d) = pick_data_dir(app) { tried.push(d) }
            tried.push(std::env::temp_dir().join(format!("MangoMusic-{}", std::process::id())));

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
        .run(tauri::generate_context!());

    if let Err(e) = res {
        log(&format!("RUN ERROR: {e}"));
    }
    log("--- exit ---");
}
