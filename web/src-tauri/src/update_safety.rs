use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
};

const UNAVAILABLE: &str = "rollback_unavailable";

fn rollback_source(
    json: &serde_json::Value,
    platform: &str,
    installed: &str,
) -> Result<(tauri::Url, String), &'static str> {
    let item = &json["rollback"][platform];
    if item["version"].as_str() != Some(installed) {
        return Err(UNAVAILABLE);
    }
    let (url, signature) = super::update_source(item["url"].as_str(), item["signature"].as_str())
        .ok_or(UNAVAILABLE)?;
    if !url.path().ends_with(".exe") {
        return Err(UNAVAILABLE);
    }
    Ok((url, signature.to_owned()))
}

fn regular(path: &Path, directory: bool) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    if directory {
        meta.is_dir()
    } else {
        meta.is_file()
    }
}

fn matches_file(path: &Path, bytes: &[u8]) -> bool {
    if !regular(path, false) {
        return false;
    }
    let Ok(mut file) = fs::File::open(path) else {
        return false;
    };
    let mut buffer = [0; 65536];
    for chunk in bytes.chunks(buffer.len()) {
        let part = &mut buffer[..chunk.len()];
        if file.read_exact(part).is_err() || part != chunk {
            return false;
        }
    }
    matches!(file.read(&mut buffer), Ok(0))
}

// Publish only after the complete signed download has been read back from disk.
fn save_installer(
    dir: &Path,
    version: &str,
    bytes: &[u8],
    free: u64,
) -> Result<PathBuf, &'static str> {
    let version = semver::Version::parse(version).map_err(|_| UNAVAILABLE)?;
    if !bytes.starts_with(b"MZ") || !regular(dir, true) {
        return Err(UNAVAILABLE);
    }
    let target = dir.join(format!("Mango-Music-{version}-setup.exe"));
    if target.try_exists().map_err(|_| UNAVAILABLE)? {
        return matches_file(&target, bytes)
            .then_some(target)
            .ok_or(UNAVAILABLE);
    }
    if free < bytes.len() as u64 + 65536 {
        return Err("no_space");
    }
    let temp = dir.join(format!("{}.part", uuid::Uuid::new_v4()));
    let mut file = fs::File::create_new(&temp).map_err(|_| UNAVAILABLE)?;
    let written = file.write_all(bytes).and_then(|_| file.sync_all());
    drop(file);
    let saved =
        written.is_ok() && matches_file(&temp, bytes) && fs::hard_link(&temp, &target).is_ok();
    let _ = fs::remove_file(temp);
    saved.then_some(target).ok_or(UNAVAILABLE)
}

use super::profile_archive::free_space;
use sha2::{Digest, Sha256};
use tauri_plugin_updater::Update;

pub struct Rollback {
    path: PathBuf,
    digest: [u8; 32],
}

fn managed_dir() -> Result<PathBuf, &'static str> {
    let data = super::data_dir().ok_or(UNAVAILABLE)?;
    if !data.ancestors().all(|p| regular(p, true)) {
        return Err(UNAVAILABLE);
    }
    let dir = data.join("rollback");
    if !dir.exists() {
        fs::create_dir(&dir).map_err(|_| UNAVAILABLE)?;
    }
    regular(&dir, true).then_some(dir).ok_or(UNAVAILABLE)
}

pub fn check_installation() -> Result<PathBuf, &'static str> {
    let root = super::project_dir().ok_or("invalid_installation")?;
    if super::is_dev_tree(&root) || !regular(&root.join("mango-hub.exe"), false) {
        return Err("invalid_installation");
    }
    Ok(root)
}

pub fn verify_install(snapshot: &Path, installer: &[u8]) -> Result<(), &'static str> {
    if !regular(snapshot, false) || super::profile_archive::inspect_archive(snapshot).is_err() {
        return Err("snapshot_failed");
    }
    if !installer.starts_with(b"MZ") {
        return Err("invalid_release");
    }
    let required = (installer.len() as u64)
        .saturating_mul(3)
        .saturating_add(256 << 20);
    for volume in [check_installation()?, std::env::temp_dir()] {
        if free_space(&volume).map_err(|_| "no_space")? < required {
            return Err("no_space");
        }
    }
    Ok(())
}

#[test]
fn update_without_rollback_rejects_missing_snapshot() {
    assert_eq!(verify_install(Path::new(""), b"MZ"), Err("snapshot_failed"));
}

pub async fn prepare<F: FnMut(usize, Option<u64>) + Send>(
    release: &Update,
    progress: impl Fn() -> F + Send,
) -> Result<Rollback, &'static str> {
    let platform = format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH);
    let (url, signature) = rollback_source(&release.raw_json, &platform, &release.current_version)?;
    if url == release.download_url || signature == release.signature {
        return Err(UNAVAILABLE);
    }
    let dir = managed_dir()?;
    // Reuse the updater context and its pinned public key for the previous installer.
    let mut previous = release.clone();
    previous.download_url = url;
    previous.signature = signature;
    previous.version = release.current_version.clone();
    let bytes = super::download_with_retry(&previous, progress)
        .await
        .map_err(|_| UNAVAILABLE)?;
    let path = save_installer(
        &dir,
        &previous.version,
        &bytes,
        free_space(&dir).map_err(|_| UNAVAILABLE)?,
    )?;
    Ok(Rollback {
        path,
        digest: Sha256::digest(&bytes).into(),
    })
}

impl Rollback {
    pub fn verify(&self, release: &Update, snapshot: &Path) -> Result<(), &'static str> {
        let dir = managed_dir()?;
        if self.path.parent() != Some(dir.as_path()) || !regular(&self.path, false) {
            return Err(UNAVAILABLE);
        }
        let mut file = fs::File::open(&self.path).map_err(|_| UNAVAILABLE)?;
        let mut hash = Sha256::new();
        let mut buf = [0; 65536];
        loop {
            let n = file.read(&mut buf).map_err(|_| UNAVAILABLE)?;
            if n == 0 {
                break;
            }
            hash.update(&buf[..n]);
        }
        if hash.finalize()[..] != self.digest {
            return Err(UNAVAILABLE);
        }
        let platform = format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH);
        let (_, signature) =
            rollback_source(&release.raw_json, &platform, &release.current_version)?;
        Receipt {
            previous: release.current_version.clone(),
            target: release.version.clone(),
            signature,
            snapshot: snapshot
                .file_name()
                .and_then(|s| s.to_str())
                .ok_or(UNAVAILABLE)?
                .into(),
            healthy: None,
        }
        .persist(&dir)
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Receipt {
    previous: String,
    target: String,
    signature: String,
    snapshot: String,
    healthy: Option<u64>,
}

impl Receipt {
    fn confirm(&mut self, running: &str, now: u64) -> bool {
        if running != self.target || self.healthy.is_some() {
            return false;
        }
        self.healthy = Some(now);
        true
    }

    fn expired(&self, now: u64) -> bool {
        self.healthy
            .is_some_and(|start| now.saturating_sub(start) >= 7 * 86400)
    }

    fn persist(&self, dir: &Path) -> Result<(), &'static str> {
        let path = dir.join("rollback.json");
        if path.exists() && !regular(&path, false) {
            return Err(UNAVAILABLE);
        }
        let temp = dir.join(format!("{}.part", uuid::Uuid::new_v4()));
        let mut file = fs::File::create_new(&temp).map_err(|_| UNAVAILABLE)?;
        let result = (|| -> std::io::Result<()> {
            serde_json::to_writer(&mut file, self)?;
            file.sync_all()?;
            drop(file);
            fs::rename(&temp, path)
        })();
        if result.is_err() {
            let _ = fs::remove_file(temp);
        }
        result.map_err(|_| UNAVAILABLE)
    }
}

fn load(dir: &Path, running: &str) -> Result<(Receipt, PathBuf), &'static str> {
    let journal = dir.join("rollback.json");
    if !regular(dir, true) || !regular(&journal, false) {
        return Err(UNAVAILABLE);
    }
    let file = fs::File::open(journal).map_err(|_| UNAVAILABLE)?;
    let receipt: Receipt = serde_json::from_reader(file.take(65536)).map_err(|_| UNAVAILABLE)?;
    let previous = semver::Version::parse(&receipt.previous).map_err(|_| UNAVAILABLE)?;
    let current = semver::Version::parse(running).map_err(|_| UNAVAILABLE)?;
    if receipt.target != running
        || !previous.pre.is_empty()
        || !super::stable_upgrade(&previous, &current)
        || receipt.signature.trim().is_empty()
    {
        return Err(UNAVAILABLE);
    }
    let path = dir.join(format!("Mango-Music-{previous}-setup.exe"));
    if !regular(&path, false) {
        return Err(UNAVAILABLE);
    }
    Ok((receipt, path))
}

fn existing_dir() -> Option<PathBuf> {
    let dir = super::data_dir()?.join("rollback");
    dir.ancestors().all(|p| regular(p, true)).then_some(dir)
}

#[cfg(windows)]
pub fn restore_pending(data: &Path, running: &str) -> std::io::Result<()> {
    restore_for_version(data, running, || {
        super::port_up(4533) || super::port_up(4540)
    })
}

#[cfg(windows)]
pub(crate) fn restore_for_version(
    data: &Path,
    running: &str,
    busy: impl FnOnce() -> bool,
) -> std::io::Result<()> {
    let dir = data.join("rollback");
    if !dir.join("rollback.json").try_exists()?
        || (data.join("navidrome.db").try_exists()? && data.join("config.json").try_exists()?)
    {
        return Ok(());
    }
    let invalid = || std::io::Error::from(std::io::ErrorKind::InvalidData);
    if !dir.ancestors().all(|p| regular(p, true)) || !regular(&dir.join("rollback.json"), false) {
        return Err(invalid());
    }
    let entry: Receipt =
        serde_json::from_reader(fs::File::open(dir.join("rollback.json"))?.take(65536))
            .map_err(|_| invalid())?;
    if entry.target != running || entry.healthy.is_some() {
        return Ok(());
    }
    let (receipt, _) = load(&dir, running).map_err(|_| invalid())?;
    if receipt.healthy.is_some() || receipt.snapshot != entry.snapshot || busy() {
        return Err(invalid());
    }
    super::profile_archive::local_backup::restore(data, &receipt.snapshot)
}

pub fn info(running: &str) -> Option<serde_json::Value> {
    let (receipt, path) = load(&existing_dir()?, running).ok()?;
    Some(serde_json::json!({"version": receipt.previous, "size": fs::metadata(path).ok()?.len()}))
}

pub enum Action {
    Install,
    Recover,
    Remove,
    Confirm,
}

pub fn recovery_requested(args: impl IntoIterator<Item = impl AsRef<std::ffi::OsStr>>) -> bool {
    let mut args = args.into_iter();
    args.next()
        .is_some_and(|a| a.as_ref() == "--mango-rollback")
        && args.next().is_none()
}

pub fn recover(app: &tauri::AppHandle) {
    let dialog = || rfd::MessageDialog::new().set_title("Восстановление Mango Music");
    let confirmed = dialog().set_description("Установить предыдущую подписанную версию Mango Music? Текущий профиль не будет заменён.")
        .set_buttons(rfd::MessageButtons::YesNo).show();
    if confirmed != rfd::MessageDialogResult::Yes {
        return;
    }
    if manage(app, Action::Recover).is_err() {
        dialog().set_description("Откат недоступен. Проверьте наличие предыдущего установщика, его подпись и свободное место.").show();
    }
}

pub fn manage(app: &tauri::AppHandle, action: Action) -> Result<(), &'static str> {
    use tauri_plugin_updater::UpdaterExt;
    let running = app.package_info().version.to_string();
    let dir = existing_dir().ok_or(UNAVAILABLE)?;
    let (mut receipt, path) = load(&dir, &running)?;
    if matches!(action, Action::Confirm) {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| UNAVAILABLE)?
            .as_secs();
        if receipt.confirm(&running, now) {
            return receipt.persist(&dir);
        }
        if !receipt.expired(now) {
            return Ok(());
        }
    }
    // The journal cannot supply a signing key, executable path or download endpoint.
    let (endpoint, key) = super::configured_update_source().ok_or(UNAVAILABLE)?;
    let metadata = serde_json::json!({"version": receipt.previous, "signature": receipt.signature, "url": endpoint.as_str()});
    let update = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|_| UNAVAILABLE)?
        .pubkey(key)
        .version_comparator(|current, candidate| {
            super::stable_upgrade(&candidate.version, &current)
        })
        .build()
        .map_err(|_| UNAVAILABLE)?
        .restore_update(metadata)
        .map_err(|_| UNAVAILABLE)?
        .ok_or(UNAVAILABLE)?;
    let size = fs::metadata(&path).map_err(|_| UNAVAILABLE)?.len();
    if size == 0 || size > 2 * 1024 * 1024 * 1024u64 {
        return Err(UNAVAILABLE);
    }
    let bytes = fs::read(&path).map_err(|_| UNAVAILABLE)?;
    if matches!(action, Action::Install | Action::Recover) {
        // Do not forward the recovery flag to the restored player.
        let update = update.restart_after_install(!matches!(action, Action::Recover));
        if free_space(&std::env::temp_dir()).map_err(|_| "no_space")? < size * 3 {
            return Err("no_space");
        }
        return update.install(bytes).map_err(|_| UNAVAILABLE);
    }
    update.verify(&bytes).map_err(|_| UNAVAILABLE)?;
    if !matches_file(&path, &bytes) {
        return Err(UNAVAILABLE);
    }
    fs::remove_file(path).map_err(|_| UNAVAILABLE)?;
    fs::remove_file(dir.join("rollback.json")).map_err(|_| UNAVAILABLE)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn standalone_recovery_only_accepts_a_fixed_argument() {
        assert!(recovery_requested(["--mango-rollback"]));
        assert!(!recovery_requested(["--mango-rollback", "other.exe"]));
        assert!(!recovery_requested(["--mango-rollback=other.exe"]));
        assert!(!recovery_requested(["--test-mode"]));
    }

    #[test]
    fn offline_signature_binds_package_and_version() {
        use tauri_plugin_updater::UpdaterExt;
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        context.config_mut().plugins = serde_json::from_value(config["plugins"].clone()).unwrap();
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();
        let updater = app
            .handle()
            .updater_builder()
            .pubkey(include_str!("../tests/fixtures/update.pub").trim())
            .endpoints(vec!["https://example.invalid/manifest".parse().unwrap()])
            .unwrap()
            .version_comparator(|_, _| true)
            .configure_client(|_| panic!("offline verification must not request a download"))
            .build()
            .unwrap();
        let restore = |version: &str| {
            updater
                .restore_update(serde_json::json!({
                    "version": version, "url": "https://example.invalid/test.exe",
                    "signature": include_str!("../tests/fixtures/update.txt.sig").trim(),
                }))
                .unwrap()
                .unwrap()
        };
        let bytes = include_bytes!("../tests/fixtures/update.txt");
        restore("0.1.0").verify(bytes).unwrap();
        assert!(restore("0.1.0").verify(b"modified").is_err());
        assert!(matches!(
            restore("0.2.0").verify(bytes),
            Err(tauri_plugin_updater::Error::SignedVersionMismatch { .. })
        ));
    }


    #[test]
    fn rollback_receipt_rejects_redirected_or_wrong_versions() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let mut receipt = Receipt {
            previous: "0.1.0".into(),
            target: "0.2.0".into(),
            signature: "test".into(),
            snapshot: "before-update-test.mango".into(),
            healthy: None,
        };
        receipt.persist(&root).unwrap();
        assert!(load(&root, "0.2.0").is_err());
        let path = save_installer(&root, "0.1.0", b"MZtest", u64::MAX).unwrap();
        assert_eq!(load(&root, "0.2.0").unwrap().1, path);
        assert!(load(&root, "0.3.0").is_err());
        for invalid in ["../escape", "0.2.0", "0.3.0", "0.1.0-beta"] {
            receipt.previous = invalid.into();
            receipt.persist(&root).unwrap();
            assert!(load(&root, "0.2.0").is_err());
        }
        assert_eq!(fs::read(&path).unwrap(), b"MZtest");
        fs::remove_file(path).unwrap();
        fs::remove_file(root.join("rollback.json")).unwrap();
        fs::remove_dir(root).unwrap();
    }

    #[test]
    fn only_healthy_target_launch_starts_retention() {
        let mut receipt = Receipt {
            previous: "0.1.0".into(),
            target: "0.2.0".into(),
            signature: "test".into(),
            snapshot: "before-update-test.mango".into(),
            healthy: None,
        };
        assert!(!receipt.confirm("0.1.0", 1));
        assert!(!receipt.expired(u64::MAX));
        assert!(receipt.confirm("0.2.0", 100));
        assert!(!receipt.confirm("0.2.0", 200));
        assert!(!receipt.expired(99));
        assert!(!receipt.expired(100 + 604799));
        assert!(receipt.expired(100 + 604800));
    }

    #[test]
    fn signatures_must_bind_the_downloaded_version() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["plugins"]["updater"]["requireSignedVersion"], true);
        let error = tauri_plugin_updater::Error::MissingSignedVersion;
        assert_eq!(
            super::super::verified_download("1", "1", Err(error)),
            Err("invalid_signature")
        );
    }

    #[test]
    fn rollback_requires_the_exact_installed_windows_release() {
        let mut metadata = serde_json::json!({"rollback":{"windows-x86_64":{
            "version":"0.1.0", "url":"https://example.org/mango.exe", "signature":"test"
        }}});
        let get = |json: &serde_json::Value| rollback_source(json, "windows-x86_64", "0.1.0");
        assert!(get(&metadata).is_ok());
        assert!(rollback_source(&metadata, "windows-aarch64", "0.1.0").is_err());
        assert!(rollback_source(&metadata, "windows-x86_64", "0.1.1").is_err());
        metadata["rollback"]["windows-x86_64"]["url"] = "http://example.org/mango.exe".into();
        assert!(get(&metadata).is_err());
        metadata["rollback"]["windows-x86_64"]["url"] = "https://example.org/mango.exe".into();
        metadata["rollback"]["windows-x86_64"]["signature"] = " ".into();
        assert!(get(&metadata).is_err());
    }

    #[test]
    fn rollback_never_overwrites_a_previous_attempt_or_saves_partial_data() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let save = |bytes: &[u8], free| save_installer(&root, "0.1.0", bytes, free);
        assert_eq!(save(b"MZtest", 1).unwrap_err(), "no_space");
        assert!(save(b"not an installer", u64::MAX).is_err());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        let path = save(b"MZtest", u64::MAX).unwrap();
        assert_eq!(save(b"MZtest", u64::MAX).unwrap(), path);
        assert!(save(b"MZdifferent", u64::MAX).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"MZtest");
        fs::remove_file(path).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
