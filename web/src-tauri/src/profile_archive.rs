//! Storage layer for already filtered, coordinated WebView and Hub snapshots.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use zip::{write::SimpleFileOptions, CompressionMethod, ZipArchive, ZipWriter};

const MAX_SECTION: u64 = 32 * 1024 * 1024;
const MAX_MANIFEST: u64 = 16 * 1024 * 1024;
const MAX_AUDIO: u64 = 512 * 1024 * 1024 * 1024;
const MAX_TRACKS: usize = 50_000;
#[path = "profile_audio.rs"]
pub mod profile_audio;
use profile_audio::Download;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Track {
    file: Download,
    content: Section,
}

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Section {
    bytes: u64,
    sha256: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    schema: u32,
    app_version: String,
    created_unix: u64,
    counts: Counts,
    web: Section,
    hub: Section,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    audio: Vec<Track>,
}

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
struct Counts {
    web_history: u64,
    online_likes: u64,
    playlists: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveSummary {
    pub fingerprint: String,
    pub app_version: String,
    pub created_unix: u64,
    pub profile_bytes: u64,
    pub web_history: u64,
    pub online_likes: u64,
    pub playlists: u64,
    pub audio_bytes: u64,
    pub audio_count: usize,
}

pub struct Snapshot {
    pub summary: ArchiveSummary,
    pub web: Vec<u8>,
    pub hub: Vec<u8>,
    audio: Vec<Track>,
}

fn invalid() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "Повреждённый или неподдерживаемый архив Mango",
    )
}

fn counts(web: &[u8], hub: &[u8]) -> io::Result<Counts> {
    if web.len() as u64 > MAX_SECTION || hub.len() as u64 > MAX_SECTION {
        return Err(invalid());
    }
    fn rows(value: &serde_json::Value) -> io::Result<u64> {
        let entries = value.as_array().ok_or_else(invalid)?;
        if !entries.iter().all(serde_json::Value::is_object) {
            return Err(invalid());
        }
        Ok(entries.len() as u64)
    }
    let (web_history, online_likes) = {
        let profile: serde_json::Value = serde_json::from_slice(web)?;
        if !profile["settings"].is_object() {
            return Err(invalid());
        }
        (rows(&profile["history"])?, rows(&profile["onlineLikes"])?)
    };
    let profile: serde_json::Value = serde_json::from_slice(hub)?;
    Ok(Counts {
        web_history,
        online_likes,
        playlists: rows(&profile["playlists"])?,
    })
}

fn section(data: &[u8]) -> Section {
    Section {
        bytes: data.len() as u64,
        sha256: Sha256::digest(data)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect(),
    }
}

fn entry(zip: &mut ZipArchive<File>, index: usize, name: &str, limit: u64) -> io::Result<Vec<u8>> {
    let item = zip.by_index(index)?;
    let size = item.size();
    if item.name_raw() != name.as_bytes()
        || !item.is_file()
        || item.is_symlink()
        || item.compression() != CompressionMethod::Stored
        || size > limit
        || item.compressed_size() != size
    {
        return Err(invalid());
    }
    let mut data = Vec::new();
    item.take(limit + 1).read_to_end(&mut data)?;
    if data.len() as u64 != size {
        return Err(invalid());
    }
    Ok(data)
}

fn stream(mut input: impl Read, mut output: impl Write, size: u64) -> io::Result<Section> {
    let mut hash = Sha256::new();
    let mut buf = [0u8; 65536];
    let mut bytes = 0;
    loop {
        let n = input.read(&mut buf)?;
        if n == 0 {
            break;
        }
        bytes += n as u64;
        if bytes > size {
            return Err(invalid());
        }
        hash.update(&buf[..n]);
        output.write_all(&buf[..n])?;
    }
    if bytes != size {
        return Err(invalid());
    }
    Ok(Section {
        bytes,
        sha256: hash.finalize().iter().map(|b| format!("{b:02x}")).collect(),
    })
}

pub fn inspect_archive(path: &Path) -> io::Result<Snapshot> {
    let mut file = File::open(path)?;
    if file.metadata()?.len() > MAX_AUDIO + 4 * MAX_SECTION {
        return Err(invalid());
    }
    // Check the original count before ZipArchive indexes entries by name.
    // Manual exports have no comment. Internal copies carry a short ASCII marker.
    let mut tail = [0u8; 22 + 128];
    let offset = file.seek(SeekFrom::End(-(tail.len() as i64)))?;
    file.read_exact(&mut tail)?;
    let pos = tail
        .windows(4)
        .rposition(|w| w == b"PK\x05\x06")
        .ok_or_else(invalid)?;
    let end = offset + pos as u64;
    let footer = tail.get(pos..pos + 22).ok_or_else(invalid)?;
    let comment = &tail[pos + 22..];
    if !comment.is_empty()
        && (!(comment.starts_with(b"MangoInternal:before-update-")
            || comment.starts_with(b"MangoInternal:before-restore-"))
            || !comment.ends_with(b".mango")
            || !comment.is_ascii())
    {
        return Err(invalid());
    }
    let size = u32::from_le_bytes(footer[12..16].try_into().unwrap()) as u64;
    let start = u32::from_le_bytes(footer[16..20].try_into().unwrap()) as u64;
    let count = u16::from_le_bytes([footer[10], footer[11]]) as usize;
    if &footer[..8] != b"PK\x05\x06\0\0\0\0"
        || footer[8..10] != footer[10..12]
        || footer[20..] != (comment.len() as u16).to_le_bytes()
        || !(3..=MAX_TRACKS + 3).contains(&count)
        || size > 256 * count as u64
    {
        return Err(invalid());
    }
    if start == u32::MAX as u64 {
        // ZIP64: fixed end record and single-disk locator emitted by our writer.
        let pos = end.checked_sub(76).ok_or_else(invalid)?;
        file.seek(SeekFrom::Start(pos))?;
        let mut extra = [0u8; 76];
        file.read_exact(&mut extra)?;
        let field = |i: usize| u64::from_le_bytes(extra[i..i + 8].try_into().unwrap());
        if &extra[..4] != b"PK\x06\x06"
            || field(4) != 44
            || field(16) != 0
            || field(24) != count as u64
            || field(32) != count as u64
            || field(40) != size
            || field(48).checked_add(size) != Some(pos)
            || &extra[56..64] != b"PK\x06\x07\0\0\0\0"
            || field(64) != pos
            || extra[72..] != [1, 0, 0, 0]
        {
            return Err(invalid());
        }
    } else if start + size != end {
        return Err(invalid());
    }
    file.rewind()?;
    let mut zip = ZipArchive::new(file)?;
    if zip.len() != count {
        return Err(invalid());
    }
    let manifest_bytes = entry(
        &mut zip,
        count - 1,
        "manifest.json",
        if count == 3 { 8192 } else { MAX_MANIFEST },
    )?;
    let manifest: Manifest = serde_json::from_slice(&manifest_bytes)?;
    if manifest.schema != (if count == 3 { 1 } else { 2 })
        || manifest.audio.len() != count - 3
        || manifest.app_version.is_empty()
    {
        return Err(invalid());
    }
    let mut audio_bytes = 0u64;
    let mut names = std::collections::HashSet::new();
    let mut ids = std::collections::HashSet::new();
    for (i, track) in manifest.audio.iter().enumerate() {
        profile_audio::validate(&track.file)?;
        let item = zip.by_index(i + 2)?;
        let n = track.content.bytes;
        audio_bytes = audio_bytes.checked_add(n).ok_or_else(invalid)?;
        if !names.insert(track.file.name.to_lowercase())
            || !ids.insert(&track.file.id)
            || item.name_raw() != format!("audio/{i}").as_bytes()
            || !item.is_file()
            || item.is_symlink()
            || n < 12
            || audio_bytes > MAX_AUDIO
            || item.size() != n
            || item.compressed_size() != n
            || item.compression() != CompressionMethod::Stored
            || stream(item, io::sink(), n)? != track.content
        {
            return Err(invalid());
        }
    }
    let web = entry(&mut zip, 0, "web.json", MAX_SECTION)?;
    let hub = entry(&mut zip, 1, "hub.json", MAX_SECTION)?;
    if section(&web) != manifest.web
        || section(&hub) != manifest.hub
        || counts(&web, &hub)? != manifest.counts
    {
        return Err(invalid());
    }
    let summary = ArchiveSummary {
        fingerprint: section(&manifest_bytes).sha256,
        app_version: manifest.app_version,
        created_unix: manifest.created_unix,
        profile_bytes: manifest.web.bytes + manifest.hub.bytes,
        web_history: manifest.counts.web_history,
        online_likes: manifest.counts.online_likes,
        playlists: manifest.counts.playlists,
        audio_bytes,
        audio_count: manifest.audio.len(),
    };
    Ok(Snapshot {
        web,
        hub,
        summary,
        audio: manifest.audio,
    })
}

pub fn stage_audio(
    path: &Path,
    fingerprint: &str,
    parent: &Path,
    mut before_write: impl FnMut(usize) -> io::Result<()>,
) -> io::Result<std::path::PathBuf> {
    let summary = inspect_archive(path)?.summary;
    if summary.fingerprint != fingerprint || summary.audio_count == 0 || !parent.is_absolute() {
        return Err(invalid());
    }
    for dir in parent.ancestors() {
        let meta = fs::symlink_metadata(dir)?;
        if !meta.is_dir() || meta.is_symlink() {
            return Err(invalid());
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 {
                return Err(invalid());
            }
        }
    }
    let mut zip = ZipArchive::new(File::open(path)?)?;
    if zip.len() != summary.audio_count + 3 {
        return Err(invalid());
    }
    let raw = entry(
        &mut zip,
        summary.audio_count + 2,
        "manifest.json",
        MAX_MANIFEST,
    )?;
    if section(&raw).sha256 != fingerprint {
        return Err(invalid());
    }
    let manifest: Manifest = serde_json::from_slice(&raw)?;
    let stage = parent.join(format!(".mango-stage-{}", uuid::Uuid::new_v4()));
    fs::create_dir(&stage)?;
    let folder = stage.join("Import");
    let mut created = Vec::new();
    let result = (|| -> io::Result<()> {
        fs::create_dir(&folder)?;
        for (index, track) in manifest.audio.iter().enumerate() {
            profile_audio::validate(&track.file)?;
            let input = zip.by_index(index + 2)?;
            if input.name_raw() != format!("audio/{index}").as_bytes()
                || !input.is_file()
                || input.is_symlink()
                || input.compression() != CompressionMethod::Stored
                || input.size() != track.content.bytes
                || input.compressed_size() != input.size()
            {
                return Err(invalid());
            }
            before_write(index)?;
            let dest = folder.join(&track.file.name);
            let mut output = File::create_new(&dest)?;
            created.push(dest);
            if stream(input, &mut output, track.content.bytes)? != track.content {
                return Err(invalid());
            }
            output.sync_all()?;
            drop(output);
            let saved = profile_audio::open_download(&stage, &track.file)?;
            if stream(saved, io::sink(), track.content.bytes)? != track.content {
                return Err(invalid());
            }
        }
        Ok(())
    })();
    if let Err(error) = result {
        for file in created {
            fs::remove_file(file)?;
        }
        if folder.try_exists()? {
            fs::remove_dir(folder)?;
        }
        fs::remove_dir(&stage)?;
        return Err(error);
    }
    Ok(stage)
}

// Check the entire batch before publishing any track. Equal names alone do not identify recordings.
fn plan_audio_merge(library: &Path, tracks: &[Track]) -> io::Result<Vec<usize>> {
    let folder = library.join("Import");
    if !library.is_absolute() {
        return Err(invalid());
    }
    for dir in folder.ancestors() {
        let meta = fs::symlink_metadata(dir)?;
        if !meta.is_dir() || meta.is_symlink() {
            return Err(invalid());
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 {
                return Err(invalid());
            }
        }
    }
    let mut missing = Vec::new();
    for (index, track) in tracks.iter().enumerate() {
        profile_audio::validate(&track.file)?;
        match fs::symlink_metadata(folder.join(&track.file.name)) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => missing.push(index),
            Err(e) => return Err(e),
            Ok(_) => {
                let existing = profile_audio::open_download(library, &track.file)?;
                if existing.metadata()?.len() != track.content.bytes
                    || stream(existing, io::sink(), track.content.bytes)? != track.content
                {
                    return Err(io::Error::new(
                        io::ErrorKind::AlreadyExists,
                        "В библиотеке уже есть другой файл с таким именем",
                    ));
                }
            }
        }
    }
    Ok(missing)
}

#[cfg(test)]
#[test]
fn merge_checks_content_before_adding_missing_tracks() -> io::Result<()> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("target")
        .join(uuid::Uuid::new_v4().to_string());
    let folder = root.join("Import");
    fs::create_dir_all(&folder)?;
    let bytes = b"ID3-test-recording-A";
    let track = |id: &str| Track {
        file: Download {
            id: id.into(),
            name: format!("{id}.mp3"),
        },
        content: section(bytes),
    };
    let tracks = [track("missing"), track("same"), track("other")];
    fs::write(folder.join("same.mp3"), bytes)?;
    fs::write(folder.join("other.mp3"), b"ID3-test-recording-B")?;
    assert_eq!(
        plan_audio_merge(&root, &tracks).unwrap_err().kind(),
        io::ErrorKind::AlreadyExists
    );
    assert!(!folder.join("missing.mp3").exists());
    assert_eq!(fs::read(folder.join("other.mp3"))?, b"ID3-test-recording-B");
    assert_eq!(plan_audio_merge(&root, &tracks[..2])?, vec![0]);
    assert!(plan_audio_merge(&root, &tracks[1..2])?.is_empty());
    fs::remove_dir_all(root)
}

// Windows directory rename fails if the destination directory already exists.
// Keep the verified batch together so a scanner never sees a half-published album.
#[cfg(windows)]
pub fn publish_first_import(stage: &Path, library: &Path) -> io::Result<()> {
    use std::os::windows::fs::MetadataExt;
    let name = stage
        .file_name()
        .and_then(|n| n.to_str())
        .and_then(|n| n.strip_prefix(".mango-stage-"))
        .ok_or_else(invalid)?;
    if !library.is_absolute()
        || stage.parent() != Some(library)
        || uuid::Uuid::parse_str(name).is_err()
    {
        return Err(invalid());
    }
    let source = stage.join("Import");
    for dir in source.ancestors() {
        let meta = fs::symlink_metadata(dir)?;
        if !meta.is_dir() || meta.file_attributes() & 0x400 != 0 {
            return Err(invalid());
        }
    }
    let destination = library.join("Import");
    if destination.try_exists()? {
        return Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            "Папка загрузок уже существует",
        ));
    }
    fs::rename(source, destination)?;
    // Publication succeeded even if another process now holds the empty directory.
    let _ = fs::remove_dir(stage);
    Ok(())
}

#[cfg(all(test, windows))]
#[test]
fn first_import_never_replaces_an_existing_directory() -> io::Result<()> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("target")
        .join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&root)?;
    let make = || -> io::Result<std::path::PathBuf> {
        let stage = root.join(format!(".mango-stage-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(stage.join("Import"))?;
        Ok(stage)
    };
    let first = make()?;
    fs::write(first.join("Import/Песня.mp3"), b"first")?;
    publish_first_import(&first, &root)?;
    let next = make()?;
    fs::write(next.join("Import/Песня.mp3"), b"second")?;
    assert_eq!(
        publish_first_import(&next, &root).unwrap_err().kind(),
        io::ErrorKind::AlreadyExists
    );
    assert_eq!(fs::read(root.join("Import/Песня.mp3"))?, b"first");
    assert_eq!(fs::read(next.join("Import/Песня.mp3"))?, b"second");
    fs::remove_dir_all(root)
}

pub fn stage_restore(dir: &Path, expected: &[u8], incoming: &[u8]) -> io::Result<String> {
    if expected.len() + incoming.len() + 32 > 2 * MAX_SECTION as usize {
        return Err(invalid());
    }
    let grant = uuid::Uuid::new_v4().to_string();
    let path = dir.join(format!(".mango-restore-{grant}.json"));
    let mut file = File::create_new(&path)?;
    let result = (|| {
        file.write_all(b"{\"expected\":")?;
        file.write_all(expected)?;
        file.write_all(b",\"incoming\":")?;
        file.write_all(incoming)?;
        file.write_all(b"}")?;
        file.sync_all()
    })();
    drop(file);
    if let Err(error) = result {
        fs::remove_file(path)?;
        return Err(error);
    }
    Ok(grant)
}

pub fn prepare_restore(path: &Path, fingerprint: &str) -> io::Result<Snapshot> {
    let snapshot = inspect_archive(path)?;
    if snapshot.summary.fingerprint != fingerprint {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Архив изменился после проверки",
        ));
    }
    if snapshot.summary.audio_count != 0 {
        return Err(invalid());
    }
    Ok(snapshot)
}

pub fn safety_copy(dir: &Path, web: &[u8], hub: &[u8]) -> io::Result<std::path::PathBuf> {
    verified_copy(dir, "before-restore", web, hub)
}

pub fn free_space(dir: &Path) -> io::Result<u64> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
        let mut path: Vec<u16> = dir.as_os_str().encode_wide().collect();
        if path.contains(&0) {
            return Err(invalid());
        }
        path.push(0);
        let mut available = 0u64;
        // Ask for the caller's quota, not the volume's total free bytes.
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                path.as_ptr(),
                &mut available,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(available)
    }
    #[cfg(not(windows))]
    Err(io::ErrorKind::Unsupported.into())
}

pub fn update_snapshot(dir: &Path, web: &[u8], hub: &[u8]) -> io::Result<std::path::PathBuf> {
    update_snapshot_with_space(dir, web, hub, free_space(dir)?)
}

fn update_snapshot_with_space(
    dir: &Path,
    web: &[u8],
    hub: &[u8],
    available: u64,
) -> io::Result<std::path::PathBuf> {
    // Stored ZIP: two payloads, up to 8 KiB of manifest, headers and allocation overhead.
    let needed = (web.len() as u64)
        .checked_add(hub.len() as u64)
        .and_then(|n| n.checked_add(64 * 1024))
        .ok_or_else(invalid)?;
    if available < needed {
        return Err(io::ErrorKind::StorageFull.into());
    }
    let archive = verified_copy(dir, "before-update", web, hub)?;
    #[cfg(windows)]
    if let Err(e) = local_backup::save(&archive) {
        let _ = fs::remove_file(&archive);
        return Err(e);
    }
    Ok(archive)
}

#[test]
fn low_space_stops_update_before_snapshot() -> io::Result<()> {
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&dir)?;
    let previous = dir.join("previous.mango");
    fs::write(&previous, b"original")?;
    let web = br#"{"settings":{},"history":[],"onlineLikes":[]}"#;
    let hub = br#"{"playlists":[]}"#;
    let result = update_snapshot_with_space(&dir, web, hub, 1);
    assert_eq!(result.unwrap_err().kind(), io::ErrorKind::StorageFull);
    assert_eq!(fs::read_dir(&dir)?.count(), 1);
    assert_eq!(fs::read(&previous)?, b"original");
    fs::remove_file(previous)?;
    fs::remove_dir(dir)
}

#[cfg(windows)]
pub(crate) mod local_backup {
    use super::*;
    use std::ffi::{c_char, c_void, CString};
    use std::ptr::{null, null_mut};

    #[link(name = "winsqlite3")]
    extern "C" {
        fn sqlite3_open_v2(
            name: *const c_char,
            db: *mut *mut c_void,
            flags: i32,
            vfs: *const c_char,
        ) -> i32;
        fn sqlite3_close(db: *mut c_void) -> i32;
        fn sqlite3_exec(
            db: *mut c_void,
            sql: *const c_char,
            callback: *const c_void,
            arg: *mut c_void,
            error: *mut *mut c_char,
        ) -> i32;
        fn sqlite3_backup_init(
            dst: *mut c_void,
            d: *const c_char,
            src: *mut c_void,
            s: *const c_char,
        ) -> *mut c_void;
        fn sqlite3_backup_step(b: *mut c_void, pages: i32) -> i32;
        fn sqlite3_backup_finish(b: *mut c_void) -> i32;
    }
    struct Db(*mut c_void);
    impl Drop for Db {
        fn drop(&mut self) {
            unsafe {
                sqlite3_close(self.0);
            }
        }
    }
    impl Db {
        fn open(path: &Path, flags: i32) -> io::Result<Self> {
            let name = CString::new(path.to_str().ok_or_else(invalid)?).map_err(|_| invalid())?;
            let mut db = Self(null_mut());
            if unsafe { sqlite3_open_v2(name.as_ptr(), &mut db.0, flags, null()) } != 0 {
                return Err(invalid());
            }
            Ok(db)
        }
        fn exec(&self, sql: &std::ffi::CStr) -> io::Result<()> {
            if unsafe { sqlite3_exec(self.0, sql.as_ptr(), null(), null_mut(), null_mut()) } != 0 {
                return Err(invalid());
            }
            Ok(())
        }
    }


    // SQLite online backup includes committed WAL pages even while Navidrome runs.
    fn copy_db(source: &Path, target: &Path) -> io::Result<()> {
        let src = Db::open(source, 1)?; // READONLY
        let dst = Db::open(target, 6)?; // READWRITE | CREATE, private staging directory
        unsafe {
            let b = sqlite3_backup_init(dst.0, c"main".as_ptr(), src.0, c"main".as_ptr());
            if b.is_null() {
                return Err(invalid());
            }
            let step = sqlite3_backup_step(b, -1);
            let finish = sqlite3_backup_finish(b);
            if step == 13 || finish == 13 {
                return Err(io::ErrorKind::StorageFull.into());
            }
            if step != 101 || finish != 0 {
                return Err(invalid());
            }
        }
        dst.exec(c"PRAGMA journal_mode=DELETE")
    }

    #[repr(C)]
    struct Blob {
        size: u32,
        data: *mut u8,
    }
    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            input: *const Blob,
            desc: *const u16,
            entropy: *const Blob,
            reserved: *mut c_void,
            prompt: *mut c_void,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
        fn CryptUnprotectData(
            input: *const Blob,
            desc: *mut *mut u16,
            entropy: *const Blob,
            reserved: *mut c_void,
            prompt: *mut c_void,
            flags: u32,
            output: *mut Blob,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(data: *mut c_void) -> *mut c_void;
    }

    fn dpapi(bytes: &[u8], decrypt: bool) -> io::Result<Vec<u8>> {
        let input = Blob {
            size: bytes.len().try_into().map_err(|_| invalid())?,
            data: bytes.as_ptr().cast_mut(),
        };
        let mut output = Blob {
            size: 0,
            data: null_mut(),
        };
        unsafe {
            // DPAPI, current Windows user only, no UI.
            let ok = if decrypt {
                CryptUnprotectData(
                    &input,
                    null_mut(),
                    null(),
                    null_mut(),
                    null_mut(),
                    1,
                    &mut output,
                )
            } else {
                CryptProtectData(
                    &input,
                    null(),
                    null(),
                    null_mut(),
                    null_mut(),
                    1,
                    &mut output,
                )
            };
            if ok == 0 {
                return Err(io::Error::last_os_error());
            }
            let result = std::slice::from_raw_parts(output.data, output.size as usize).to_vec();
            LocalFree(output.data.cast());
            Ok(result)
        }
    }

    fn digest(path: &Path) -> io::Result<Vec<u8>> {
        use sha2::{Digest, Sha256};
        let mut hash = Sha256::new();
        let mut file = File::open(path)?;
        let mut buf = [0; 65536];
        loop {
            let n = file.read(&mut buf)?;
            if n == 0 {
                break;
            }
            hash.update(&buf[..n]);
        }
        Ok(hash.finalize().to_vec())
    }

    fn binding(db: &Path, archive: &Path) -> io::Result<Vec<u8>> {
        let mut tag = digest(db)?;
        tag.extend(digest(archive)?);
        tag.extend(archive.canonicalize()?.as_os_str().as_encoded_bytes());
        tag.push(0);
        Ok(tag)
    }

    pub(crate) fn restore(data: &Path, name: &str) -> io::Result<()> {
        use std::os::windows::fs::MetadataExt;
        let db = data.join("navidrome.db");
        let cfg = data.join("config.json");
        let (has_db, has_cfg) = (db.try_exists()?, cfg.try_exists()?);
        if has_db && has_cfg {
            return Ok(());
        }
        if !name.starts_with("before-update-")
            || !name.ends_with(".mango")
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')
        {
            return Err(invalid());
        }
        let dir = data.join("update-backups");
        let archive = dir.join(name);
        let local = archive.with_extension("local");
        let source = local.join("navidrome.db");
        let protected = local.join("config.json.dpapi");
        for path in [data, &dir, &local, &archive, &source, &protected, &db, &cfg] {
            if (path == db && !has_db) || (path == cfg && !has_cfg) {
                continue;
            }
            let meta = fs::symlink_metadata(path)?;
            if meta.file_attributes() & 0x400 != 0
                || meta.is_dir() != (path == data || path == dir || path == local)
            {
                return Err(invalid());
            }
        }
        for base in [data, local.as_path()] {
            for suffix in ["wal", "shm", "journal"] {
                if base.join(format!("navidrome.db-{suffix}")).try_exists()? {
                    return Err(invalid());
                }
            }
        }
        let payload = dpapi(&fs::read(protected)?, true)?;
        let tag = binding(&source, &archive)?;
        let bytes = payload.strip_prefix(tag.as_slice()).ok_or_else(invalid)?;
        if !serde_json::from_slice::<serde_json::Value>(
            bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes),
        )
        .map_err(|_| invalid())?
        .is_object()
        {
            return Err(invalid());
        }
        if has_cfg && fs::read(&cfg)? != bytes {
            return Err(invalid());
        }
        // Publish without replacing any existing file. A restart can finish a partial pair.
        let stage = data.join(format!(".restore-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&stage)?;
        let result = (|| {
            let temp_db = stage.join("navidrome.db");
            let temp_cfg = stage.join("config.json");
            // A WAL database and its standalone snapshot can differ in header bytes.
            if has_db && digest(&db)? != tag[..32] {
                copy_db(&db, &temp_db)?;
                if digest(&temp_db)? != tag[..32] {
                    return Err(invalid());
                }
            }
            if !has_db {
                fs::copy(&source, &temp_db)?;
                if digest(&temp_db)? != tag[..32] {
                    return Err(invalid());
                }
            }
            if !has_cfg {
                let mut f = File::create_new(&temp_cfg)?;
                f.write_all(bytes)?;
                f.sync_all()?;
            }
            if !has_db {
                fs::hard_link(temp_db, &db)?;
            }
            if !has_cfg {
                fs::hard_link(temp_cfg, &cfg)?;
            }
            Ok(())
        })();
        let _ = fs::remove_dir_all(stage);
        result
    }

    pub(super) fn save(archive: &Path) -> io::Result<()> {
        use std::os::windows::fs::MetadataExt;
        let dir = archive.parent().ok_or_else(invalid)?;
        if dir.file_name() != Some(std::ffi::OsStr::new("update-backups")) {
            return Ok(());
        }
        let data = dir.parent().ok_or_else(invalid)?;
        let db = data.join("navidrome.db");
        let config = data.join("config.json");
        if !db.try_exists()? && !config.try_exists()? {
            for name in [
                "navidrome.db-wal",
                "navidrome.db-shm",
                "navidrome.db-journal",
                "navidrome.toml",
            ] {
                if data.join(name).try_exists()? {
                    return Err(invalid());
                }
            }
            return Ok(());
        }
        for file in [&db, &config] {
            let meta = fs::symlink_metadata(file)?;
            if !meta.is_file() || meta.file_attributes() & 0x400 != 0 || meta.len() == 0 {
                return Err(invalid());
            }
        }
        let bytes = fs::read(&config)?;
        let cfg: serde_json::Value =
            serde_json::from_slice(bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&bytes))
                .map_err(|_| invalid())?;
        if !cfg.is_object() {
            return Err(invalid());
        }
        let stage = dir.join(format!(".pending-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&stage)?;
        let result = (|| {
            let target = stage.join("navidrome.db");
            copy_db(&db, &target)?;
            if fs::metadata(&target)?.len() == 0 || fs::read(&config)? != bytes {
                return Err(invalid());
            }
            let mut payload = binding(&target, archive)?;
            payload.extend_from_slice(&bytes);
            let protected = dpapi(&payload, false)?;
            let path = stage.join("config.json.dpapi");
            let mut file = File::create_new(&path)?;
            file.write_all(&protected)?;
            file.sync_all()?;
            drop(file);
            if fs::read(&path)? != protected {
                return Err(invalid());
            }
            fs::rename(&stage, archive.with_extension("local"))
        })();
        if result.is_err() {
            let _ = fs::remove_dir_all(stage);
        }
        result
    }

    #[test]
    fn update_keeps_live_databases_separate_and_exports_no_local_files() -> io::Result<()> {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let web = br#"{"settings":{},"history":[],"onlineLikes":[]}"#;
        let hub = br#"{"playlists":[]}"#;
        for id in ["alpha", "beta"] {
            let data = root.join(id);
            let dir = data.join("update-backups");
            fs::create_dir_all(&dir)?;
            let cfg = format!(r#"{{"navidrome":{{"password":"fixture-{id}"}}}}"#);
            fs::write(data.join("config.json"), &cfg)?;
            assert!(update_snapshot(&dir, web, hub).is_err());
            assert_eq!(fs::read_dir(&dir)?.count(), 0);
            let live = Db::open(&data.join("navidrome.db"), 6)?;
            let sql = CString::new(format!(
                "PRAGMA journal_mode=WAL; CREATE TABLE {id}(n); INSERT INTO {id} VALUES(1);"
            ))
            .unwrap();
            live.exec(&sql)?;
            let archive = update_snapshot(&dir, web, hub)?;
            let local = archive.with_extension("local");
            let copy = Db::open(&local.join("navidrome.db"), 1)?;
            copy.exec(&CString::new(format!("SELECT n FROM {id}")).unwrap())?;
            let encrypted = fs::read(local.join("config.json.dpapi"))?;
            assert!(!encrypted.is_empty() && encrypted != cfg.as_bytes());
            drop(copy);
            drop(live);
            let name = archive.file_name().unwrap().to_str().unwrap();
            let db = data.join("navidrome.db");
            let config = data.join("config.json");
            fs::remove_file(&config)?;
            restore(&data, name)?;
            assert!(fs::read(&config)? == cfg.as_bytes());
            // Simulate a normal Navidrome open/close before the next independent failure.
            Db::open(&db, 2)?.exec(c"SELECT count(*) FROM sqlite_master")?;
            fs::remove_file(&db)?;
            fs::write(&config, b"{}")?;
            assert!(restore(&data, name).is_err() && !db.exists());
            fs::write(&config, &cfg)?;
            restore(&data, name)?;
            fs::remove_file(&config)?;
            restore(&data, name)?;
            assert!(fs::read(&config)? == cfg.as_bytes());
            fs::write(&config, b"{}")?;
            restore(&data, name)?;
            assert_eq!(fs::read(&config)?, b"{}");
            fs::remove_file(&config)?;
            fs::remove_file(&db)?;
            let export = data.join("manual.mango");
            export_profile(&export, web, hub)?;
            for path in [archive, export] {
                assert_eq!(ZipArchive::new(File::open(&path)?)?.len(), 3);
                assert!(!fs::read(path)?.windows(8).any(|s| s == b"fixture-"));
            }
        }
        fs::remove_dir_all(root)
    }
}

fn verified_copy(
    dir: &Path,
    prefix: &str,
    web: &[u8],
    hub: &[u8],
) -> io::Result<std::path::PathBuf> {
    fs::create_dir_all(dir)?;
    let meta = fs::symlink_metadata(dir)?;
    if !meta.is_dir() {
        return Err(invalid());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err(invalid());
        }
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(io::Error::other)?;
    let path = dir.join(format!(
        "{prefix}-{}-{}.mango",
        now.as_nanos(),
        uuid::Uuid::new_v4()
    ));
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(invalid)?;
    write_archive(
        &path,
        web,
        hub,
        Path::new(""),
        &[],
        0,
        Some(format!("MangoInternal:{name}")),
    )?;
    let saved = inspect_archive(&path)?;
    if saved.web != web || saved.hub != hub {
        return Err(invalid());
    }
    Ok(path)
}

pub fn export_profile(path: &Path, web: &[u8], hub: &[u8]) -> io::Result<()> {
    export_with_audio(path, web, hub, Path::new(""), &[], 0)
}

pub fn export_with_audio(
    path: &Path,
    web: &[u8],
    hub: &[u8],
    root: &Path,
    items: &[Download],
    expected: u64,
) -> io::Result<()> {
    write_archive(path, web, hub, root, items, expected, None)
}

fn write_archive(
    path: &Path,
    web: &[u8],
    hub: &[u8],
    root: &Path,
    items: &[Download],
    expected: u64,
    internal_marker: Option<String>,
) -> io::Result<()> {
    if items.len() > MAX_TRACKS
        || expected > MAX_AUDIO
        || profile_audio::measure(root, items)? != expected
    {
        return Err(invalid());
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(io::Error::other)?;
    let mut manifest = Manifest {
        schema: if items.is_empty() { 1 } else { 2 },
        audio: Vec::new(),
        app_version: env!("CARGO_PKG_VERSION").to_owned(),
        created_unix: now.as_secs(),
        counts: counts(web, hub)?,
        web: section(web),
        hub: section(hub),
    };
    let temp = path.with_file_name(format!(
        ".mango-{}-{}.tmp",
        std::process::id(),
        now.as_nanos()
    ));
    let stage = |label: &'static str| {
        move |err: io::Error| io::Error::new(err.kind(), format!("{label}: {err}"))
    };
    let file = File::create_new(&temp).map_err(stage("Создание временного архива"))?;
    let result = (|| {
        let mut zip = ZipWriter::new(file);
        // Bind the uninstall marker to this exact generated name, never to manual exports.
        if let Some(marker) = internal_marker {
            zip.set_comment(marker);
        }
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        for (name, content) in [("web.json", web), ("hub.json", hub)] {
            zip.start_file(name, options)?;
            zip.write_all(content)?;
        }
        let mut remaining = expected;
        for (i, item) in items.iter().enumerate() {
            let input = profile_audio::open_download(root, item)?;
            let size = input.metadata()?.len();
            remaining = remaining.checked_sub(size).ok_or_else(invalid)?;
            zip.start_file(
                format!("audio/{i}"),
                options.large_file(size >= u32::MAX as u64),
            )?;
            let content = stream(input, &mut zip, size)?;
            manifest.audio.push(Track {
                file: Download {
                    id: item.id.clone(),
                    name: item.name.clone(),
                },
                content,
            });
        }
        if remaining != 0 {
            return Err(invalid());
        }
        let bytes = serde_json::to_vec(&manifest)?;
        if bytes.len() as u64 > MAX_MANIFEST {
            return Err(invalid());
        }
        zip.start_file("manifest.json", options)?;
        zip.write_all(&bytes)?;
        let completed = zip.finish()?;
        completed
            .sync_all()
            .map_err(stage("Сохранение архива на диск"))?;
        drop(completed);
        let saved = inspect_archive(&temp).map_err(stage("Проверка временного архива"))?;
        if saved.web != web || saved.hub != hub {
            return Err(invalid());
        }
        // Unlike rename, hard_link never replaces an existing destination.
        fs::hard_link(&temp, path).map_err(stage("Публикация архива"))
    })();
    let cleanup = fs::remove_file(temp).map_err(stage("Удаление временного файла"));
    result.and(cleanup)
}

#[cfg(windows)]
fn file_identity(file: &File) -> io::Result<(u32, u32, u32)> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: both the borrowed handle and output buffer live throughout the call.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok((
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
    ))
}

#[cfg(windows)]
fn undo_link(path: &Path, expected: (u32, u32, u32)) -> io::Result<()> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::{
        FileDispositionInfo, SetFileInformationByHandle, DELETE, FILE_DISPOSITION_INFO,
        FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES,
    };
    let file = match File::options()
        .access_mode(DELETE | FILE_READ_ATTRIBUTES)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
    {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        result => result?,
    };
    if file_identity(&file)? != expected {
        return Ok(());
    }
    // Delete through the verified handle, not a second lookup of the path.
    let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
    // SAFETY: the buffer has the layout and size specified by FileDispositionInfo.
    if unsafe {
        SetFileInformationByHandle(
            file.as_raw_handle(),
            FileDispositionInfo,
            std::ptr::from_ref(&disposition).cast(),
            std::mem::size_of_val(&disposition) as u32,
        )
    } == 0
    {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(windows)]
fn merge_audio(
    stage: &Path,
    library: &Path,
    tracks: &[Track],
    mut before_link: impl FnMut(usize) -> io::Result<()>,
) -> io::Result<()> {
    let token = stage
        .file_name()
        .and_then(|n| n.to_str())
        .and_then(|n| n.strip_prefix(".mango-stage-"));
    if stage.parent() != Some(library)
        || token.and_then(|s| uuid::Uuid::parse_str(s).ok()).is_none()
    {
        return Err(invalid());
    }
    let missing = plan_audio_merge(library, tracks)?;
    let mut published = Vec::new();
    let result = (|| -> io::Result<()> {
        for i in missing {
            before_link(i)?;
            let track = &tracks[i];
            let source = profile_audio::open_download(stage, &track.file)?;
            let identity = file_identity(&source)?;
            if stream(source, io::sink(), track.content.bytes)? != track.content {
                return Err(invalid());
            }
            let target = library.join("Import").join(&track.file.name);
            fs::hard_link(stage.join("Import").join(&track.file.name), &target)?;
            published.push((target, identity));
        }
        for (path, expected) in &published {
            if file_identity(&File::open(path)?)? != *expected {
                return Err(invalid());
            }
        }
        Ok(())
    })();
    if let Err(error) = result {
        let mut failure = error;
        for (path, identity) in published.iter().rev() {
            if let Err(e) = undo_link(path, *identity) {
                failure = e;
            }
        }
        return Err(failure);
    }
    for track in tracks {
        fs::remove_file(stage.join("Import").join(&track.file.name))?;
    }
    fs::remove_dir(stage.join("Import"))?;
    fs::remove_dir(stage)
}

#[cfg(all(test, windows))]
#[test]
fn merge_rolls_back_only_its_own_links() -> io::Result<()> {
    for case in ["success", "failure", "replaced"] {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(uuid::Uuid::new_v4().to_string());
        let stage = root.join(format!(".mango-stage-{}", uuid::Uuid::new_v4()));
        let dest = root.join("Import");
        fs::create_dir_all(&dest)?;
        fs::create_dir_all(stage.join("Import"))?;
        let bytes = b"ID3-test-recording-A";
        let tracks: Vec<_> = ["same", "one", "two"]
            .into_iter()
            .map(|id| Track {
                file: Download {
                    id: id.into(),
                    name: format!("{id}.mp3"),
                },
                content: section(bytes),
            })
            .collect();
        for t in &tracks {
            fs::write(stage.join("Import").join(&t.file.name), bytes)?;
        }
        fs::write(dest.join("same.mp3"), bytes)?;
        let result = merge_audio(&stage, &root, &tracks, |i| {
            if i == 2 && case != "success" {
                if case == "replaced" {
                    fs::remove_file(dest.join("one.mp3"))?;
                    fs::write(dest.join("one.mp3"), b"unrelated")?;
                }
                return Err(io::Error::other("interrupted"));
            }
            Ok(())
        });
        assert_eq!(result.is_ok(), case == "success");
        assert_eq!(fs::read(dest.join("same.mp3"))?, bytes);
        assert_eq!(dest.join("two.mp3").exists(), case == "success");
        match case {
            "success" => {
                assert_eq!(fs::read(dest.join("one.mp3"))?, bytes);
                assert!(plan_audio_merge(&root, &tracks)?.is_empty());
            }
            "replaced" => assert_eq!(fs::read(dest.join("one.mp3"))?, b"unrelated"),
            _ => assert!(!dest.join("one.mp3").exists()),
        }
        fs::remove_dir_all(root)?;
    }
    Ok(())
}

#[cfg(windows)]
pub fn restore_downloads(
    path: &Path,
    fingerprint: &str,
    library: &Path,
) -> io::Result<Vec<Download>> {
    let snapshot = inspect_archive(path)?;
    if snapshot.summary.fingerprint != fingerprint || snapshot.audio.is_empty() {
        return Err(invalid());
    }
    let tracks = snapshot.audio;
    let existing = library.join("Import").try_exists()?;
    if existing && plan_audio_merge(library, &tracks)?.is_empty() {
        return Ok(tracks.into_iter().map(|t| t.file).collect());
    }
    let stage = stage_audio(path, fingerprint, library, |_| Ok(()))?;
    let result = if existing {
        merge_audio(&stage, library, &tracks, |_| Ok(()))
    } else {
        publish_first_import(&stage, library)
    };
    if let Err(error) = result {
        // Only remove unchanged files from our own stage; leave unexpected entries untouched.
        for track in &tracks {
            if let Ok(file) = profile_audio::open_download(&stage, &track.file) {
                let identity = file_identity(&file)?;
                if stream(file, io::sink(), track.content.bytes)? == track.content {
                    undo_link(&stage.join("Import").join(&track.file.name), identity)?;
                }
            }
        }
        let _ = fs::remove_dir(stage.join("Import"));
        let _ = fs::remove_dir(stage);
        return Err(error);
    }
    if !plan_audio_merge(library, &tracks)?.is_empty() {
        return Err(invalid());
    }
    Ok(tracks.into_iter().map(|t| t.file).collect())
}
