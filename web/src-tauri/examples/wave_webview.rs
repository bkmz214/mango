#![cfg_attr(windows, windows_subsystem = "windows")]

fn main() {
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    assert!(std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none());
    assert!(std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_none());
    let profile = std::path::PathBuf::from(std::env::args_os().nth(1).expect("fixture profile"));
    let port: u16 = std::env::args().nth(2).expect("fixture port").parse().unwrap();
    assert!(!matches!(port, 0 | 4533 | 4540 | 8090 | 46731));
    let mode = std::env::args().nth(3).unwrap_or_default();
    let native_resize = mode == "--native-resize";
    let visible = native_resize || mode == "--visible-transparent";
    let origin = format!("http://127.0.0.1:{port}");
    // CDP supplies all service responses. If detached, the fixture server rejects proxy requests.
    let args = format!("--mute-audio --autoplay-policy=no-user-gesture-required --disable-background-networking --disable-component-update --remote-debugging-port=0 --proxy-server=http://127.0.0.1:{port} --proxy-bypass-list=\"<-loopback>;127.0.0.1:{port}\"");
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    tauri::Builder::default().setup(move |app| {
        let resize_gate = profile.join("native-resize.ready");
        let builder = WebviewWindowBuilder::new(app, "wave-fixture", WebviewUrl::External("about:blank".parse()?))
            .title("Mango Music — isolated visual fixture")
            .inner_size(1320.0, 860.0)
            .min_inner_size(980.0, 640.0)
            .theme(Some(tauri::Theme::Dark))
            .transparent(visible)
            .visible(visible)
            .data_directory(profile)
            .additional_browser_args(&args)
            .on_navigation(move |url| url.as_str() == "about:blank" || url.origin().ascii_serialization() == origin);
        #[cfg(windows)]
        let builder = if visible && std::env::var_os("MANGO_TEST_LEGACY_NATIVE_BACKGROUND").is_none() {
            builder.background_color(tauri::webview::Color(0, 0, 0, 0))
        } else {
            builder
        };
        let window = builder.build()?;
        if native_resize {
            std::thread::spawn(move || {
                let pause = std::time::Duration::from_millis(50);
                for _ in 0..600 {
                    if resize_gate.is_file() {
                        if window.maximize().is_ok() {
                            let hold = if std::env::var_os("MANGO_TEST_INSPECT_NATIVE").is_some() { 15 } else { 2 };
                            std::thread::sleep(std::time::Duration::from_secs(hold));
                            let _ = window.unmaximize();
                        }
                        return;
                    }
                    std::thread::sleep(pause);
                }
            });
        }
        Ok(())
    }).run(context).expect("isolated WebView2");
}
