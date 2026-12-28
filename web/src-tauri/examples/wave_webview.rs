#![cfg_attr(windows, windows_subsystem = "windows")]

fn main() {
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    assert!(std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none());
    assert!(std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_none());
    let profile = std::path::PathBuf::from(std::env::args_os().nth(1).expect("fixture profile"));
    let port: u16 = std::env::args().nth(2).expect("fixture port").parse().unwrap();
    assert!(!matches!(port, 0 | 4533 | 4540 | 8090 | 46731));
    let origin = format!("http://127.0.0.1:{port}");
    // CDP supplies all service responses. If detached, the fixture server rejects proxy requests.
    let args = format!("--mute-audio --autoplay-policy=no-user-gesture-required --disable-background-networking --disable-component-update --remote-debugging-port=0 --proxy-server=http://127.0.0.1:{port} --proxy-bypass-list=\"<-loopback>;127.0.0.1:{port}\"");
    let mut context = tauri::generate_context!();
    context.config_mut().app.windows.clear();
    tauri::Builder::default().setup(move |app| {
        WebviewWindowBuilder::new(app, "wave-fixture", WebviewUrl::External("about:blank".parse()?))
            .visible(false)
            .data_directory(profile)
            .additional_browser_args(&args)
            .on_navigation(move |url| url.as_str() == "about:blank" || url.origin().ascii_serialization() == origin)
            .build()?;
        Ok(())
    }).run(context).expect("isolated WebView2");
}
