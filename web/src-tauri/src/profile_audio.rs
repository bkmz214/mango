use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{self, Read, Seek},
    path::Path,
};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Download {
    pub id: String,
    pub name: String,
}

fn invalid() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "Некорректный файл загрузки Mango",
    )
}

#[cfg(windows)]
fn checked_open(path: &Path) -> io::Result<File> {
    use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_REPARSE_POINT,
        FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
    };
    let file = File::options()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: the borrowed file handle stays open and info is writable for the call.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    if info.nNumberOfLinks != 1 || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(invalid());
    }
    Ok(file)
}

#[cfg(unix)]
fn checked_open(path: &Path) -> io::Result<File> {
    use std::os::unix::fs::MetadataExt;
    let file = File::open(path)?;
    if file.metadata()?.nlink() != 1 {
        return Err(invalid());
    }
    Ok(file)
}

pub fn validate(item: &Download) -> io::Result<()> {
    let lower = item.name.to_lowercase();
    let stem = lower.split('.').next().unwrap_or_default().trim_end();
    if item.id.is_empty()
        || item.id.len() > 128
        || !item
            .id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
        || stem.is_empty()
        || matches!(stem, "con" | "prn" | "aux" | "nul")
        || ((stem.starts_with("com") || stem.starts_with("lpt"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit())
        || lower
            .chars()
            .any(|c| c.is_control() || "\\/:*?\"<>|".contains(c))
        || !(lower.ends_with(".mp3") || lower.ends_with(".m4a"))
    {
        return Err(invalid());
    }
    Ok(())
}

pub fn open_download(root: &Path, item: &Download) -> io::Result<File> {
    validate(item)?;
    if !root.is_absolute() {
        return Err(invalid());
    }
    let lower = item.name.to_lowercase();
    let path = root.join("Import").join(&item.name);
    for entry in path.ancestors() {
        let meta = fs::symlink_metadata(entry)?;
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes()
                & windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT
                != 0
            {
                return Err(invalid());
            }
        }
        if meta.is_symlink() || (entry == path && !meta.is_file()) {
            return Err(invalid());
        }
    }
    let mut file = checked_open(&path)?;
    let mut header = [0; 12];
    file.read_exact(&mut header)?;
    let valid = if lower.ends_with(".mp3") {
        header.starts_with(b"ID3") || (header[0] == 0xff && header[1] & 0xe6 == 0xe2)
    } else {
        &header[4..8] == b"ftyp" && matches!(&header[8..12], b"M4A " | b"isom" | b"mp42")
    };
    if !valid {
        return Err(invalid());
    }
    file.rewind()?;
    Ok(file)
}

pub fn measure(root: &Path, items: &[Download]) -> io::Result<u64> {
    let mut names = HashSet::new();
    let mut ids = HashSet::new();
    let mut total = 0u64;
    for item in items {
        if !ids.insert(&item.id) || !names.insert(item.name.to_lowercase()) {
            return Err(invalid());
        }
        let size = open_download(root, item)?.metadata()?.len();
        total = total.checked_add(size).ok_or_else(invalid)?;
    }
    Ok(total)
}
