#[path = "../src/profile_audio.rs"]
mod profile_audio;
use profile_audio::{measure, Download};
use std::{fs, io, path::Path};

#[test]
fn measures_only_explicit_regular_downloads() -> io::Result<()> {
    let root = Path::new(env!("CARGO_TARGET_TMPDIR")).join(uuid::Uuid::new_v4().to_string());
    let folder = root.join("Import");
    fs::create_dir_all(&folder)?;
    let item = |id: &str, name: &str| Download { id: id.into(), name: name.into() };
    fs::write(folder.join("Песня.mp3"), b"ID3\x04\0\0\0\0\0\0sample")?;
    fs::write(folder.join("mix.m4a"), b"\0\0\0\x10ftypM4A \0\0\0\0")?;
    fs::write(root.join("other.mp3"), b"ID3\x04\0\0\0\0\0\0other")?;
    fs::hard_link(root.join("other.mp3"), folder.join("link.mp3"))?;
    fs::write(folder.join("bad.mp3"), b"not an audio file")?;
    let first = || item("a", "Песня.mp3");
    assert_eq!(measure(&root, &[first(), item("b", "mix.m4a")])?, 32);
    for name in ["../other.mp3", "..\\other.mp3", "bad.mp3", "link.mp3", "x:ads.mp3", "CON.mp3", "missing.mp3", "mix.m4a.bad"] {
        assert!(measure(&root, &[item("a", name)]).is_err(), "{name}");
    }
    assert!(measure(&root, &[first(), item("b", "Песня.mp3")]).is_err());
    assert!(measure(&root, &[first(), item("a", "mix.m4a")]).is_err());
    assert_eq!(fs::read(root.join("other.mp3"))?, b"ID3\x04\0\0\0\0\0\0other");
    fs::remove_dir_all(root)
}
