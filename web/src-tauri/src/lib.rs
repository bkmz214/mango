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
    let tmp = dir.join("data").join("tmp");
    let _ = std::fs::create_dir_all(&tmp);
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
    #[allow(unused_mut)]
    let mut cmd = std::process::Command::new(&exe);
    cmd.arg("--configfile")
        .arg(dir.join("navidrome.toml"))
        .current_dir(&runtime)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);
    match cmd.spawn()
    {
        Ok(child) => log(&format!("server: spawned pid {}", child.id())),
        Err(e) => log(&format!("server: spawn ERR {e}")),
    }
}

/// Hub (поиск/скачивание): node tools/hub-server.mjs, порт 4540.
fn ensure_hub() {
    if port_up(4540) {
        log("hub: already running");
        return;
    }
    let Some(dir) = project_dir() else { return };
    let script = dir.join("tools").join("hub-server.mjs");
    if !script.is_file() {
        log("hub: script missing");
        return;
    }
    #[allow(unused_mut)]
    let mut cmd = std::process::Command::new("node");
    cmd.arg(&script)
        .current_dir(&dir)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);
    match cmd.spawn()
    {
        Ok(child) => log(&format!("hub: spawned pid {}", child.id())),
        Err(e) => log(&format!("hub: spawn ERR {e}")),
    }
}

/// Эмбеддер: uvicorn на 8090 из embedder/.venv. Без него онбординг и векторы не считаются.
fn ensure_embedder() {
    if port_up(8090) {
        log("embedder: already running");
        return;
    }
    let Some(dir) = project_dir() else {
        log("embedder: project dir not found");
        return;
    };
    let py = dir.join("embedder").join(".venv").join("Scripts").join("python.exe");
    if !py.is_file() {
        log("embedder: python.exe missing");
        return;
    }
    #[allow(unused_mut)]
    let mut cmd = std::process::Command::new(&py);
    cmd.args(["-u", "-m", "uvicorn", "server:app", "--app-dir", "embedder", "--host", "127.0.0.1", "--port", "8090"])
        .current_dir(&dir)
        // Веса кладём внутрь проекта: запись в %USERPROFILE%\.cache блокируется песочницей.
        .env("HF_HOME", dir.join(".hf"))
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x08000000);
    match cmd.spawn() {
        Ok(child) => log(&format!("embedder: spawned pid {}", child.id())),
        Err(e) => log(&format!("embedder: spawn ERR {e}")),
    }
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
