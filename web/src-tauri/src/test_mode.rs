//! Isolated Windows smoke test. Never enter the normal startup or register its IPC commands.
use std::fs;
use std::io::{self, BufRead, BufReader};
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    mpsc, Arc,
};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{WebviewUrl, WebviewWindowBuilder};

fn port(line: &str) -> io::Result<u16> {
    line.trim_end()
        .strip_prefix("MANGO-TEST ")
        .and_then(|n| n.parse::<u16>().ok())
        .filter(|n| !matches!(*n, 0 | 4540 | 4533 | 8090 | 46731))
        .ok_or_else(|| io::Error::other("invalid diagnostic port"))
}

pub(super) fn run() -> Result<(), Box<dyn std::error::Error>> {
    let exe = std::env::current_exe()?;
    let dir = exe.parent().ok_or("no executable directory")?;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
    let root = dir.join(format!("test-{}-{stamp}", std::process::id()));
    fs::create_dir(&root)?;
    let profile = root.join("webview");
    fs::create_dir(&profile)?;
    if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_some()
        || std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_some()
    {
        return Err("WebView2 overrides are not allowed".into());
    }
    let audio = std::env::args_os().any(|arg| arg == "--test-audio");
    let mut hub = Command::new(dir.join("mango-hub.exe"))
        .arg("--test-mode")
        .args(audio.then_some("--test-audio"))
        .current_dir(&root)
        .creation_flags(0x08000000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        let out = hub.stdout.take().ok_or("missing Hub stdout")?;
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut line = String::new();
            if BufReader::new(out).read_line(&mut line).is_ok() {
                let _ = tx.send(line);
            }
        });
        let port = port(&rx.recv_timeout(Duration::from_secs(8))?)?;
        let address = format!("http://127.0.0.1:{port}/health");
        let response = ureq::AgentBuilder::new()
            .redirects(0)
            .timeout(Duration::from_secs(3))
            .build()
            .get(&address)
            .call()?;
        if response.status() != 200 {
            return Err("Hub not ready".into());
        }
        let health = response.into_string()?;
        if !health.contains("\"schemaSupported\"") || !health.contains("\"ok\":true") {
            return Err("unexpected diagnostic response".into());
        }
        fs::write(root.join("health.txt"), format!("{port} 200"))?;
        let loaded = Arc::new(AtomicBool::new(false));
        let signal = loaded.clone();
        let mut context = tauri::generate_context!();
        context.config_mut().app.windows.clear();
        let report = root.join("audio.csv");
        tauri::Builder::default().setup(move |app| {
            // The test window uses the packaged frontend, never the diagnostic JSON as HTML.
            let ready = format!("http://127.0.0.1:{port}/__mango_ui_ready");
            let probe = format!(r#"
                if ({audio}) window.__mangoAudioPort = {port};
                document.addEventListener('DOMContentLoaded', () => {{
                    const check = async () => {{
                        const root = document.getElementById('root');
                        if (!root || !root.querySelector('button') || !root.querySelector('audio')) return;
                        observer.disconnect();
                        const res = await fetch('{address}', {{cache:'no-store', credentials:'omit', redirect:'error'}});
                        if (res.status !== 200) return;
                        const state = await res.json();
                        if (state.ok && Number.isInteger(state.schemaSupported) && state.schemaVersion === state.schemaSupported && state.services)
                            if ({audio}) window.dispatchEvent(new Event('mango-test-start')); else location.replace('{ready}');
                    }};
                    const observer = new MutationObserver(check);
                    observer.observe(document.body, {{childList:true, subtree:true}});
                    check();
                }}, {{once:true}});
            "#);
            let handle = app.handle().clone();
            let watchdog = handle.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(if audio { 75 } else { 15 }));
                watchdog.exit(1);
            });
            WebviewWindowBuilder::new(app, "diagnostic", WebviewUrl::App("index.html".into()))
                .title("Mango Music — isolated UI").visible(false).data_directory(profile)
                .initialization_script(&probe)
                .on_web_resource_request(move |_, response| {
                    // Applied before parsing the embedded page: no access to production services.
                    response.headers_mut().insert("Content-Security-Policy",
                        format!("default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src http://127.0.0.1:{port}/health http://127.0.0.1:{port}/yt-gain; media-src {}; base-uri 'none'; form-action 'none'", if audio {format!("http://127.0.0.1:{port}/yt-audio")} else {"'none'".to_string()}).parse().unwrap());
                })
                .additional_browser_args("--mute-audio --disable-background-networking --disable-component-update --no-proxy-server --host-resolver-rules=\"MAP * ~NOTFOUND, EXCLUDE 127.0.0.1\"")
                .on_navigation(move |next| {
                    if audio && next.as_str().starts_with(&format!("{ready}?")) {
                        let encoded = next.query().unwrap_or_default();
                        if encoded.len() < 4000 && encoded.len() % 2 == 0 && encoded.bytes().all(|b| b.is_ascii_hexdigit()) {
                            let bytes = encoded.as_bytes().chunks_exact(2).map(|c| u8::from_str_radix(std::str::from_utf8(c).unwrap_or(""), 16).unwrap_or_default()).collect::<Vec<_>>();
                            let rows = String::from_utf8_lossy(&bytes);
                            let csv = format!("id,start_ms,seek_ms,duration_s,ended\n{}", rows.replace(';', "\n"));
                            let ok = fs::write(&report, csv).is_ok() && rows.split(';').count() == 10 && rows.split(';').all(|row| row.ends_with(",1"));
                            signal.store(ok, Ordering::Release);
                        }
                        handle.exit(0);
                        return false;
                    }
                    if !audio && next.as_str() == ready {
                        // Consume the signal locally; never dispatch the navigation.
                        signal.store(true, Ordering::Release);
                        handle.exit(0);
                        return false;
                    }
                    matches!(next.scheme(), "http" | "https")
                        && next.host_str() == Some("tauri.localhost") && next.port().is_none()
                        && matches!(next.path(), "/" | "/index.html")
                }).build()?;
            Ok(())
        }).build(context)?.run_return(|_, _| {});
        if !loaded.load(Ordering::Acquire) {
            return Err("WebView failed".into());
        }
        fs::write(
            root.join("webview-ok"),
            b"root:button+audio; GET /health 200; schema matched",
        )?;
        Ok(())
    })();
    drop(hub.stdin.take());
    if !hub.wait()?.success() {
        return Err("Hub failed".into());
    }
    fs::write(root.join("hub-closed"), b"EOF")?;
    result
}

#[test]
fn reject_production_ports_and_invalid_messages() {
    for reply in [
        "MANGO-TEST 4540",
        "MANGO-TEST 0",
        "MANGO-TEST 8090",
        "4541",
        "MANGO-TEST 65536",
    ] {
        assert!(port(reply).is_err());
    }
    assert_eq!(port("MANGO-TEST 52100\n").unwrap(), 52100);
}
