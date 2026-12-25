use mango_music_lib::profile_archive::{self, export_profile, inspect_archive};
use std::{fs, io::Write, time::SystemTime};
use zip::{write::SimpleFileOptions, ZipWriter};

#[test]
fn update_snapshot_is_verified_and_never_replaces_a_previous_attempt() -> std::io::Result<()> {
    let root = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join(uuid::Uuid::new_v4().to_string());
    fs::create_dir_all(&root)?;
    let web = br#"{"settings":{},"history":[],"onlineLikes":[]}"#;
    let hub = br#"{"playlists":[]}"#;
    let path = profile_archive::update_snapshot(&root, web, hub)?;
    let saved = inspect_archive(&path)?;
    assert_eq!(saved.web, web);
    assert_eq!(saved.hub, hub);
    assert_eq!(saved.summary.audio_count, 0);
    assert_eq!(saved.summary.audio_bytes, 0);
    let original = fs::read(&path)?;
    let marker = format!("MangoInternal:{}", path.file_name().unwrap().to_str().unwrap());
    assert!(original.ends_with(marker.as_bytes()));
    let manual = root.join("manual.mango");
    export_profile(&manual, web, hub)?;
    assert!(zip::ZipArchive::new(fs::File::open(manual)?)?.comment().is_empty());
    assert!(profile_archive::update_snapshot(&root, b"invalid", hub).is_err());
    assert_eq!(fs::read(&path)?, original);
    let next = profile_archive::update_snapshot(&root, web, hub)?;
    assert_ne!(next, path);
    assert_eq!(fs::read(path)?, original);
    fs::remove_dir_all(root)
}

#[test]
fn streams_and_checks_downloads() -> std::io::Result<()> {
    use profile_archive::{export_with_audio, profile_audio::Download};
    let root = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join(uuid::Uuid::new_v4().to_string());
    fs::create_dir_all(root.join("Import"))?;
    let output = root.join("music.mango");
    let name = "Песня.mp3";
    let bytes = b"ID3\x04\0\0\0\0\0\0music-content";
    fs::write(root.join("Import").join(name), bytes)?;
    let files = [Download { id: "track1".into(), name: name.into() }];
    let web = br#"{"settings":{},"history":[],"onlineLikes":[]}"#;
    let hub = br#"{"playlists":[]}"#;
    assert!(export_with_audio(&output, web, hub, &root, &files, 0).is_err());
    assert!(!output.exists());
    export_with_audio(&output, web, hub, &root, &files, bytes.len() as u64)?;
    let summary = inspect_archive(&output)?.summary;
    assert_eq!(summary.audio_count, 1);
    assert_eq!(summary.audio_bytes, bytes.len() as u64);
    let mut raw = fs::read(&output)?;
    let pos = raw.windows(bytes.len()).position(|w| w == bytes).unwrap();
    raw[pos + 12] ^= 1;
    fs::write(&output, raw)?;
    assert!(inspect_archive(&output).is_err());
    fs::remove_dir_all(root)
}

#[test]
fn stages_audio_without_touching_existing_library() -> std::io::Result<()> {
    use profile_archive::{export_with_audio, profile_audio::Download, stage_audio};
    let root = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join(uuid::Uuid::new_v4().to_string());
    let source = root.join("source");
    let target = root.join("target");
    fs::create_dir_all(source.join("Import"))?;
    fs::create_dir_all(target.join("Import"))?;
    let existing = target.join("Import/Песня.mp3");
    fs::write(&existing, b"original")?;
    let files = [Download { id: "a".into(), name: "Песня.mp3".into() },
                 Download { id: "b".into(), name: "Mix.mp3".into() }];
    for item in &files {
        fs::write(source.join("Import").join(&item.name), format!("ID3-test-audio-{}", item.id))?;
    }
    let output = root.join("music.mango");
    export_with_audio(&output, br#"{"settings":{},"history":[],"onlineLikes":[]}"#,
        br#"{"playlists":[]}"#, &source, &files, 32)?;
    let fingerprint = inspect_archive(&output)?.summary.fingerprint;
    assert!(stage_audio(&output, "wrong", &target, |_| Ok(())).is_err());
    assert!(stage_audio(&output, &fingerprint, &target, |index| {
        if index == 1 { return Err(std::io::Error::other("full")); }
        Ok(())
    }).is_err());
    assert_eq!(fs::read_dir(&target)?.count(), 1);
    let stage = stage_audio(&output, &fingerprint, &target, |_| Ok(()))?;
    for item in &files {
        assert_eq!(fs::read(stage.join("Import").join(&item.name))?, fs::read(source.join("Import").join(&item.name))?);
    }
    assert_eq!(fs::read(&existing)?, b"original");
    #[cfg(windows)] {
        use profile_archive::restore_downloads;
        let clean = root.join("clean");
        fs::create_dir(&clean)?;
        assert!(restore_downloads(&output, &fingerprint, &target).is_err());
        assert_eq!(fs::read(&existing)?, b"original");
        assert!(!target.join("Import/Mix.mp3").exists());
        assert_eq!(fs::read_dir(&target)?.count(), 2); // Import and the explicit test stage
        for _ in 0..2 {
            let restored = restore_downloads(&output, &fingerprint, &clean)?;
            assert_eq!(restored.len(), 2);
            assert_eq!(restored[0].id, "a");
            assert_eq!(fs::read_dir(&clean)?.count(), 1);
            for item in &files {
                assert_eq!(fs::read(clean.join("Import").join(&item.name))?, fs::read(source.join("Import").join(&item.name))?);
            }
        }
    }
    fs::remove_dir_all(root)
}

#[test]
fn restore_requires_same_preview_and_verified_safety_copy() -> std::io::Result<()> {
    use profile_archive::{prepare_restore, safety_copy};
    let dir = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("restore-{}-{}", std::process::id(), SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap().as_nanos()));
    fs::create_dir(&dir)?;
    let path = dir.join("selected.mango");
    let web = br#"{"history":[],"onlineLikes":[],"settings":{"mango.theme":"black"}}"#;
    let old = br#"{"history":[],"onlineLikes":[],"settings":{}}"#;
    let hub = br#"{"playlists":[]}"#;
    export_profile(&path, web, hub)?;
    let preview = inspect_archive(&path)?.summary;
    let backup = dir.join("safety");
    assert!(safety_copy(&backup, b"{}", hub).is_err());
    let copy = safety_copy(&backup, old, hub)?;
    assert_eq!(inspect_archive(&copy)?.web, old);
    let saved = prepare_restore(&path, &preview.fingerprint)?;
    assert_eq!(saved.web, web);
    let grant = profile_archive::stage_restore(&dir, hub, &saved.hub)?;
    let stage = dir.join(format!(".mango-restore-{grant}.json"));
    let staged: serde_json::Value = serde_json::from_slice(&fs::read(&stage)?)?;
    assert_eq!(staged["expected"], serde_json::json!({"playlists":[]}));
    assert_eq!(staged["incoming"], staged["expected"]);
    fs::remove_file(stage)?;
    fs::remove_file(&path)?;
    export_profile(&path, old, hub)?;
    assert!(prepare_restore(&path, &preview.fingerprint).is_err());
    let second = safety_copy(&backup, web, hub)?;
    assert_ne!(second, copy);
    assert_eq!(inspect_archive(&copy)?.web, old);
    fs::remove_file(copy)?;
    fs::remove_file(second)?;
    fs::remove_dir(backup)?;
    fs::remove_file(path)?;
    fs::remove_dir(dir)
}

#[test]
fn web_and_hub_through_mango_file() -> std::io::Result<()> {
    use std::{path::Path, process::Command};
    let node = || {
        let mut cmd = Command::new("node");
        cmd.current_dir(Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap())
            .arg("src-tauri/tests/profile_transfer.mjs");
        cmd
    };
    let source = node().arg("source").output()?;
    assert!(source.status.success(), "{}", String::from_utf8_lossy(&source.stderr));
    let data: serde_json::Value = serde_json::from_slice(&source.stdout)?;
    let path = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("Перенос-{}.mango", std::process::id()));
    export_profile(&path, &serde_json::to_vec(&data["web"])?, &serde_json::to_vec(&data["hub"])?)?;
    let result = inspect_archive(&path);
    fs::remove_file(&path)?;
    let saved = result?;
    assert_eq!((saved.summary.web_history, saved.summary.online_likes, saved.summary.playlists), (1, 1, 1));
    let restored = serde_json::json!({
        "web": serde_json::from_slice::<serde_json::Value>(&saved.web)?,
        "hub": serde_json::from_slice::<serde_json::Value>(&saved.hub)?,
    });
    assert!(node().arg("restore").arg(restored.to_string()).arg(data["expectedTaste"].to_string()).status()?.success());
    Ok(())
}

#[test]
fn profile_archive_roundtrip() -> std::io::Result<()> {
    let stamp = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap().as_nanos();
    let dir = std::path::Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join(format!("mango-test-{}-{stamp}", std::process::id()));
    fs::create_dir(&dir).expect("create isolated test directory");
    let path = dir.join("Музыка.mango");
    let web = r#"{"history":[{"title":"Весна"}],"onlineLikes":[],"settings":{}}"#.as_bytes();
    let hub = br#"{"playlists":[]}"#;
    export_profile(&path, web, hub).expect("write first backup");
    let saved = inspect_archive(&path).expect("read published backup");
    assert_eq!(saved.web, web);
    assert_eq!(saved.hub, hub);
    assert_eq!(saved.summary.web_history, 1);
    assert_eq!(saved.summary.online_likes, 0);
    assert_eq!(saved.summary.playlists, 0);
    assert_eq!(saved.summary.profile_bytes, (web.len() + hub.len()) as u64);
    assert_eq!(saved.summary.app_version, env!("CARGO_PKG_VERSION"));
    assert!(saved.summary.created_unix > 0);
    let bytes = fs::read(&path)?;
    assert_eq!(export_profile(&path, web, hub).unwrap_err().kind(), std::io::ErrorKind::AlreadyExists);
    assert_eq!(fs::read(&path)?, bytes);
    assert_eq!(fs::read_dir(&dir)?.count(), 1);
    let bad = dir.join("broken.mango");
    // Duplicate a central directory entry without changing any payload or checksum.
    let end = bytes.len() - 22;
    assert_eq!(&bytes[end..end + 4], b"PK\x05\x06");
    let central = u32::from_le_bytes(bytes[end+16..end+20].try_into().unwrap()) as usize;
    let length = |offset| u16::from_le_bytes([bytes[central+offset], bytes[central+offset+1]]) as usize;
    let first_len = 46 + length(28) + length(30) + length(32);
    let mut duplicate = bytes[..central+first_len].to_vec();
    duplicate.extend_from_slice(&bytes[central..]);
    let footer = &mut duplicate[end+first_len..];
    footer[8..12].copy_from_slice(&[4, 0, 4, 0]);
    footer[12..16].copy_from_slice(&((end-central+first_len) as u32).to_le_bytes());
    fs::write(&bad, duplicate)?;
    assert!(inspect_archive(&bad).is_err(), "duplicate web.json");
    let mut manifest: serde_json::Value = serde_json::from_reader(
        zip::ZipArchive::new(fs::File::open(&path)?)?.by_name("manifest.json")?,
    )?;
    assert_eq!(manifest["web"]["sha256"].as_str().unwrap().len(), 64);
    let rejected = dir.join("invalid-sections.mango");
    assert_eq!(export_profile(&rejected, hub, web).unwrap_err().kind(), std::io::ErrorKind::InvalidData);
    assert!(!rejected.exists());
    for case in ["checksum", "version", "path", "size", "counts"] {
        manifest["counts"]["web_history"] = serde_json::json!(if case == "counts" { 99 } else { 1 });
        manifest["schema"] = serde_json::json!(if case == "version" { 2 } else { 1 });
        let mut z = ZipWriter::new(fs::File::create(&bad)?);
        let opt = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        z.start_file(if case == "path" { "../web.json" } else { "web.json" }, opt)?;
        let mut data = web.to_vec();
        if case == "checksum" { data[3] = b'x'; }
        if case == "size" { data.push(b' '); }
        z.write_all(&data)?;
        z.start_file("hub.json", opt)?;
        z.write_all(hub)?;
        z.start_file("manifest.json", opt)?;
        serde_json::to_writer(&mut z, &manifest)?;
        drop(z.finish()?);
        assert!(inspect_archive(&bad).is_err(), "{case}");
    }
    fs::remove_file(bad).expect("remove malformed fixture");
    fs::remove_file(path).expect("remove valid fixture");
    fs::remove_dir(dir)
}
