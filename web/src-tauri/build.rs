use std::env;
use std::fs;

fn pubkey_after(colon_part: &str) -> Option<String> {
    let rest = colon_part.trim_start().strip_prefix(':')?.trim_start();
    let quoted = rest.strip_prefix('"')?;
    Some(quoted.split_once('"')?.0.to_string())
}

fn endpoint_after(colon_part: &str) -> Option<String> {
    let pos = colon_part.find("https://")?;
    let rest = &colon_part[pos + 8..];
    Some(format!("https://{}", rest.split_once('"')?.0))
}

fn main() {
    tauri_build::build();
    println!("cargo:rerun-if-env-changed=MANGO_UPDATE_ENDPOINT");
    println!("cargo:rerun-if-env-changed=MANGO_UPDATE_PUBLIC_KEY");
    println!("cargo:rerun-if-changed=tauri.conf.json");

    // lib.rs читает option_env!("MANGO_UPDATE_ENDPOINT"/"MANGO_UPDATE_PUBLIC_KEY"):
    // передаём их во все сборки (включая `tauri build` без ручного окружения),
    // если переменная уже задана снаружи — она приоритетнее.
    let conf = fs::read_to_string("tauri.conf.json").unwrap_or_default();
    if env::var("MANGO_UPDATE_ENDPOINT").is_err() {
        if let Some((_, tail)) = conf.split_once("\"endpoints\"") {
            if let Some(url) = endpoint_after(tail).filter(|u| u.starts_with("https://")) {
                println!("cargo:rustc-env=MANGO_UPDATE_ENDPOINT={url}");
            }
        }
    }
    if env::var("MANGO_UPDATE_PUBLIC_KEY").is_err() {
        if let Some((_, tail)) = conf.split_once("\"pubkey\"") {
            if let Some(key) = pubkey_after(tail).filter(|k| !k.is_empty()) {
                println!("cargo:rustc-env=MANGO_UPDATE_PUBLIC_KEY={key}");
            }
        }
    }
}
