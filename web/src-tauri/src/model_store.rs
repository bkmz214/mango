use std::{
    fs, io,
    path::{Path, PathBuf},
};

use sha2::{Digest, Sha256};
use std::io::Read;

// Версия весов не зависит от номера выпуска Mango.
const FILES: [(&str, u64, &str); 2] = [
    (
        "audio.onnx",
        2553124,
        "a123067fd2c91e21381527f9cd141116851a96da52057f70f864747cf5b8618f",
    ),
    (
        "audio.onnx.data",
        1270620160,
        "8d3c7096de2bb53b2b9b2257ddf280b058934379b2a8eedf55315f6c02acebab",
    ),
];

fn valid(path: &Path, size: u64, digest: &str) -> io::Result<bool> {
    if !path.try_exists()? {
        return Ok(false);
    }
    let meta = path.symlink_metadata()?;
    if !meta.is_file() || meta.len() != size {
        return Ok(false);
    }
    let mut input = fs::File::open(path)?;
    let mut hash = Sha256::new();
    let mut buf = vec![0; 256 * 1024];
    loop {
        let n = input.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
    }
    Ok(hash
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>()
        == digest)
}

fn unchanged(dir: &Path, files: &[(&str, u64, &str)]) -> io::Result<bool> {
    let marker = fs::read_to_string(dir.join(".verified-v1"))?;
    for (name, size, digest) in files.iter().copied() {
        let path = dir.join(name);
        let meta = path.symlink_metadata()?;
        if !meta.is_file() || meta.len() != size {
            return Ok(false);
        }
        let modified = meta
            .modified()?
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, name))?;
        let expected = format!(
            "{name} {size} {digest} {} {}\n",
            modified.as_secs(),
            modified.subsec_nanos()
        );
        if !marker.contains(&expected) {
            return Ok(false);
        }
    }
    Ok(true)
}

fn write_marker(dir: &Path, files: &[(&str, u64, &str)]) -> io::Result<()> {
    let marker = dir.join(".verified-v1.part");
    let mut out = fs::File::create(&marker)?;
    for (name, size, digest) in files.iter().copied() {
        let modified = fs::metadata(dir.join(name))?
            .modified()?
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, name))?;
        use std::io::Write;
        writeln!(
            out,
            "{name} {size} {digest} {} {}",
            modified.as_secs(),
            modified.subsec_nanos()
        )?;
    }
    out.sync_all()?;
    drop(out);
    fs::rename(marker, dir.join(".verified-v1"))
}

pub fn prepare(source: &Path, data: &Path) -> io::Result<PathBuf> {
    let dir = data.join("models/onnx-v1");
    fs::create_dir_all(&dir)?;
    if unchanged(&dir, &FILES).unwrap_or(false) {
        return Ok(dir);
    }
    for (name, size, digest) in FILES {
        let dest = dir.join(name);
        if valid(&dest, size, digest)? {
            continue;
        }
        let mut input = fs::File::open(source.join(name))?;
        let part = dir.join(format!("{name}.{}.part", std::process::id()));
        let mut output = fs::File::create_new(&part)?;
        let result = (|| {
            io::copy(&mut input, &mut output)?;
            output.sync_all()?;
            drop(output);
            if !valid(&part, size, digest)? {
                return Err(io::Error::new(io::ErrorKind::InvalidData, name));
            }
            fs::rename(&part, &dest)
        })();
        if result.is_err() {
            let _ = fs::remove_file(part);
        }
        result?;
    }
    write_marker(&dir, &FILES)?;
    Ok(dir)
}

/// Подготовка модели в профиле: уже готовое берётся локально без сети,
/// затем недостающее копируется из старой папки установки, остаток скачивается.
pub fn ensure(
    legacy: Option<&Path>,
    data: &Path,
    base_url: &str,
    on_progress: &mut dyn FnMut(u64, u64),
) -> io::Result<PathBuf> {
    ensure_files(legacy, data, base_url, &FILES, on_progress)
}

/// Человекочитаемый статус при сбое загрузки модели: повтор кнопкой «Повторить»,
/// без перезапуска приложения. 404 означает неопубликованный/не найденный релиз весов.
pub fn retry_hint(err: &io::Error) -> String {
    let text = err.to_string();
    if err.kind() == io::ErrorKind::NotFound || text.contains("404") {
        "модель рекомендаций ещё не опубликована на сервере (404) — нажмите «Повторить», когда релиз model-v1 будет доступен".to_string()
    } else if text.contains("SHA256") {
        "скачанная модель повреждена (SHA256 не совпал) — нажмите «Повторить» для повторной загрузки".to_string()
    } else {
        "модель рекомендаций не скачалась — проверьте интернет и нажмите «Повторить»".to_string()
    }
}

fn ensure_files(
    legacy: Option<&Path>,
    data: &Path,
    base_url: &str,
    files: &[(&str, u64, &str)],
    on_progress: &mut dyn FnMut(u64, u64),
) -> io::Result<PathBuf> {
    use std::io::Write;
    let dir = data.join("models/onnx-v1");
    fs::create_dir_all(&dir)?;
    if unchanged(&dir, files).unwrap_or(false) {
        return Ok(dir);
    }

    let mut pending: Vec<(&str, u64, &str)> = Vec::new();
    for (name, size, digest) in files.iter().copied() {
        if !valid(&dir.join(name), size, digest)? {
            pending.push((name, size, digest));
        }
    }
    if pending.is_empty() {
        write_marker(&dir, files)?;
        return Ok(dir);
    }

    let total: u64 = pending.iter().map(|(_, size, _)| *size).sum();
    let mut done = 0u64;
    let part = dir.join(format!(".download-{}.part", std::process::id()));
    for (name, size, digest) in pending {
        let dest = dir.join(name);
        let legacy_file = legacy.map(|root| root.join(name));
        let from_legacy = match &legacy_file {
            Some(p) => valid(p, size, digest)?,
            None => false,
        };

        let result = (|| -> io::Result<()> {
            let mut reader: Box<dyn Read> = if from_legacy {
                Box::new(fs::File::open(legacy_file.as_ref().unwrap())?)
            } else {
                let url = format!("{}/{name}", base_url.trim_end_matches('/'));
                let agent = ureq::AgentBuilder::new()
                    .timeout_connect(std::time::Duration::from_secs(30))
                    .timeout_read(std::time::Duration::from_secs(120))
                    .build();
                let resp = agent
                    .get(&url)
                    .call()
                    .map_err(|e| match e {
                        ureq::Error::Status(404, _) => io::Error::new(
                            io::ErrorKind::NotFound,
                            format!("{name}: сервер вернул 404 (релиз model-v1 ещё не опубликован)"),
                        ),
                        ureq::Error::Status(code, _) => io::Error::new(
                            io::ErrorKind::Other,
                            format!("{name}: сервер вернул код {code}"),
                        ),
                        other => io::Error::new(io::ErrorKind::Other, format!("{name}: ошибка соединения ({other})")),
                    })?;
                if let Some(len) = resp.header("content-length").and_then(|v| v.parse::<u64>().ok()) {
                    if len != size {
                        return Err(io::Error::new(
                            io::ErrorKind::InvalidData,
                            format!("{name}: ожидался размер {size}, получен {len}"),
                        ));
                    }
                }
                Box::new(resp.into_reader())
            };

            let mut output = fs::File::create(&part)?;
            let mut buf = vec![0u8; 256 * 1024];
            let mut in_file = 0u64;
            loop {
                let n = reader.read(&mut buf)?;
                if n == 0 {
                    break;
                }
                output.write_all(&buf[..n])?;
                in_file += n as u64;
                on_progress(done + in_file, total);
            }
            output.sync_all()?;
            drop(output);
            if !valid(&part, size, digest)? {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    format!("{name}: SHA256 не совпал"),
                ));
            }
            if dest.exists() {
                fs::remove_file(&dest)?;
            }
            fs::rename(&part, &dest)
        })();

        if result.is_err() {
            let _ = fs::remove_file(&part);
        }
        result?;
        done += size;
        on_progress(done, total);
    }

    write_marker(&dir, files)?;
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn migrate_real_model() {
        let source = Path::new("../../embedder/models");
        let data = PathBuf::from(format!("target/model-test-{}", std::process::id()));
        fs::create_dir(&data).unwrap();
        let dir = prepare(source, &data).unwrap();
        assert!(dir.starts_with(&data));
        let weights = dir.join("audio.onnx.data");
        let stamp = weights.metadata().unwrap().modified().unwrap();
        let absent = data.join("no-old-installer");
        assert_eq!(prepare(&absent, &data).unwrap(), dir);
        fs::write(dir.join("audio.onnx"), vec![0; 2553124]).unwrap();
        assert!(prepare(&absent, &data).is_err());
        assert_eq!(prepare(source, &data).unwrap(), dir);
        assert_eq!(weights.metadata().unwrap().modified().unwrap(), stamp);
        assert_eq!(
            fs::read(dir.join("audio.onnx")).unwrap(),
            fs::read(source.join("audio.onnx")).unwrap()
        );
        fs::remove_dir_all(data).unwrap();
    }

    type Spec<'a> = (&'static str, u64, &'a str);

    fn hex_digest(bytes: &[u8]) -> String {
        Sha256::digest(bytes)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect()
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let d = PathBuf::from("target").join(format!(
            "mango-model-store-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn sample_files() -> (Vec<Vec<u8>>, Vec<String>) {
        let a = b"onnx-graph-payload".to_vec();
        let b: Vec<u8> = (0..16384u32).map(|i| (i % 251) as u8).collect();
        let digests = vec![hex_digest(&a), hex_digest(&b)];
        (vec![a, b], digests)
    }

    fn specs<'a>(digests: &'a [String], sizes: (u64, u64)) -> [Spec<'a>; 2] {
        [
            ("audio.onnx", sizes.0, digests[0].as_str()),
            ("audio.onnx.data", sizes.1, digests[1].as_str()),
        ]
    }

    struct Server {
        url: String,
        port: u16,
        hits: std::sync::Arc<std::sync::atomic::AtomicUsize>,
        stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
        handle: Option<std::thread::JoinHandle<()>>,
    }

    impl Drop for Server {
        fn drop(&mut self) {
            self.stop.store(true, std::sync::atomic::Ordering::SeqCst);
            let _ = std::net::TcpStream::connect(("127.0.0.1", self.port));
            if let Some(h) = self.handle.take() {
                let _ = h.join();
            }
        }
    }

    /// Настоящий HTTP-сервер на 127.0.0.1: отдаёт файлы из map или портит ответ по флагу.
    fn start_server(
        bodies: std::collections::HashMap<&'static str, Vec<u8>>,
        serve_broken: bool,
    ) -> Server {
        use std::io::{BufRead, Write};
        use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
        use std::sync::{Arc, Mutex};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let stop = Arc::new(AtomicBool::new(false));
        let bodies = Arc::new(Mutex::new(bodies));
        let (h_hits, h_stop) = (hits.clone(), stop.clone());
        let handle = std::thread::spawn(move || {
            for stream in listener.incoming() {
                if h_stop.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(mut stream) = stream else { continue };
                let mut reader = std::io::BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                if reader.read_line(&mut line).is_err() || line.trim().is_empty() {
                    continue;
                }
                loop {
                    let mut hdr = String::new();
                    if reader.read_line(&mut hdr).is_err() || hdr == "\r\n" || hdr.is_empty() {
                        break;
                    }
                }
                let req_path = line.split_whitespace().nth(1).unwrap_or("");
                let name = req_path.rsplit('/').next().unwrap_or("").to_string();
                let body = if line.starts_with("CONNECT") {
                    None
                } else {
                    bodies.lock().unwrap().get(name.as_str()).cloned()
                };
                h_hits.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                match body {
                    Some(mut bytes) => {
                        if serve_broken && name == "audio.onnx.data" {
                            let n = bytes.len();
                            bytes[n - 1] ^= 0xFF;
                        }
                        let head = format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            bytes.len()
                        );
                        let _ = stream.write_all(head.as_bytes());
                        let _ = stream.write_all(&bytes);
                    }
                    None => {
                        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    }
                }
                let _ = stream.flush();
            }
        });
        Server {
            port: addr.port(),
            url: format!("http://{addr}/model"),
            hits,
            stop,
            handle: Some(handle),
        }
    }

    fn map_of(a: Vec<u8>, b: Vec<u8>) -> std::collections::HashMap<&'static str, Vec<u8>> {
        std::collections::HashMap::from([("audio.onnx", a), ("audio.onnx.data", b)])
    }

    fn part_files(dir: &Path) -> Vec<PathBuf> {
        if !dir.is_dir() {
            return Vec::new();
        }
        fs::read_dir(dir)
            .unwrap()
            .filter_map(|e| e.ok().map(|x| x.path()))
            .filter(|p| p.extension().is_some_and(|ext| ext == "part"))
            .collect()
    }

    #[test]
    fn valid_profile_store_needs_no_source_and_no_network() {
        let base = temp_dir("reuse");
        let data = base.join("profile");
        let (bytes, digests) = sample_files();
        let files = specs(&digests, (bytes[0].len() as u64, bytes[1].len() as u64));
        let dir = data.join("models/onnx-v1");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("audio.onnx"), &bytes[0]).unwrap();
        fs::write(dir.join("audio.onnx.data"), &bytes[1]).unwrap();
        let srv = start_server(map_of(bytes[0].clone(), bytes[1].clone()), false);
        let mut calls = 0;
        let got = ensure_files(None, &data, &srv.url, &files, &mut |_, _| calls += 1).unwrap();
        assert_eq!(got, dir);
        assert_eq!(srv.hits.load(std::sync::atomic::Ordering::SeqCst), 0);
        assert_eq!(calls, 0);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn legacy_install_model_copied_without_network() {
        let base = temp_dir("legacy");
        let legacy = base.join("old-install/embedder/models");
        let data = base.join("profile");
        fs::create_dir_all(&legacy).unwrap();
        let (bytes, digests) = sample_files();
        let files = specs(&digests, (bytes[0].len() as u64, bytes[1].len() as u64));
        fs::write(legacy.join("audio.onnx"), &bytes[0]).unwrap();
        fs::write(legacy.join("audio.onnx.data"), &bytes[1]).unwrap();
        let srv = start_server(map_of(bytes[0].clone(), bytes[1].clone()), false);
        let dir = ensure_files(Some(&legacy), &data, &srv.url, &files, &mut |_, _| {}).unwrap();
        assert_eq!(dir, data.join("models/onnx-v1"));
        assert_eq!(fs::read(dir.join("audio.onnx.data")).unwrap(), bytes[1]);
        assert_eq!(srv.hits.load(std::sync::atomic::Ordering::SeqCst), 0);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn missing_model_downloads_once_and_reuses_cache() {
        let base = temp_dir("download");
        let data = base.join("profile");
        let (bytes, digests) = sample_files();
        let files = specs(&digests, (bytes[0].len() as u64, bytes[1].len() as u64));
        let srv = start_server(map_of(bytes[0].clone(), bytes[1].clone()), false);
        let mut last = (0u64, 0u64);
        let dir = ensure_files(None, &data, &srv.url, &files, &mut |d, t| last = (d, t)).unwrap();
        assert_eq!(fs::read(dir.join("audio.onnx")).unwrap(), bytes[0]);
        assert_eq!(fs::read(dir.join("audio.onnx.data")).unwrap(), bytes[1]);
        assert_eq!(last.0, last.1);
        assert!(last.1 > 0);
        assert!(part_files(&dir).is_empty(), "остались .part файлы");
        let hits = srv.hits.load(std::sync::atomic::Ordering::SeqCst);
        assert_eq!(hits, 2);
        ensure_files(None, &data, &srv.url, &files, &mut |_, _| {}).unwrap();
        assert_eq!(srv.hits.load(std::sync::atomic::Ordering::SeqCst), hits, "модель скачана повторно");
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn corrupted_file_redownloaded_only_once_and_keeps_sibling_mtime() {
        let base = temp_dir("corrupt");
        let data = base.join("profile");
        let (bytes, digests) = sample_files();
        let files = specs(&digests, (bytes[0].len() as u64, bytes[1].len() as u64));
        let srv = start_server(map_of(bytes[0].clone(), bytes[1].clone()), false);
        let dir = ensure_files(None, &data, &srv.url, &files, &mut |_, _| {}).unwrap();
        let stamp = fs::metadata(dir.join("audio.onnx")).unwrap().modified().unwrap();
        // Портим только weights, размер сохраняем — ловится только SHA256.
        let mut broken = bytes[1].clone();
        broken[0] ^= 0xFF;
        fs::write(dir.join("audio.onnx.data"), &broken).unwrap();
        ensure_files(None, &data, &srv.url, &files, &mut |_, _| {}).unwrap();
        assert_eq!(fs::read(dir.join("audio.onnx.data")).unwrap(), bytes[1]);
        assert_eq!(fs::metadata(dir.join("audio.onnx")).unwrap().modified().unwrap(), stamp);
        assert_eq!(srv.hits.load(std::sync::atomic::Ordering::SeqCst), 3);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn bad_download_hash_or_404_leaves_no_part_and_no_fake_model() {
        let base = temp_dir("badnet");
        let (bytes, digests) = sample_files();
        let files = specs(&digests, (bytes[0].len() as u64, bytes[1].len() as u64));

        // 1) Сервер отдаёт повреждённый weights: размер совпадает, SHA256 нет.
        let data1 = base.join("p1");
        let srv_broken = start_server(map_of(bytes[0].clone(), bytes[1].clone()), true);
        assert!(ensure_files(None, &data1, &srv_broken.url, &files, &mut |_, _| {}).is_err());
        let dir1 = data1.join("models/onnx-v1");
        assert!(part_files(&dir1).is_empty());
        assert_eq!(srv_broken.hits.load(std::sync::atomic::Ordering::SeqCst), 2, "скачивание до сервера не дошло");
        assert_eq!(fs::read(dir1.join("audio.onnx")).unwrap(), bytes[0], "валидный первый файл должен сохраниться");
        if let Ok(b) = fs::read(dir1.join("audio.onnx.data")) {
            assert_eq!(hex_digest(&b), digests[1], "битые веса приняты как модель");
        }

        // 2) Сервер отдаёт 404 — ошибка, а не пустой файл модели.
        let data2 = base.join("p2");
        let srv_empty = start_server(std::collections::HashMap::new(), false);
        assert!(ensure_files(None, &data2, &srv_empty.url, &files, &mut |_, _| {}).is_err());
        assert!(srv_empty.hits.load(std::sync::atomic::Ordering::SeqCst) >= 1, "запрос 404 не ушёл на сервер");
        assert!(part_files(&data2.join("models/onnx-v1")).is_empty());
        assert!(!data2.join("models/onnx-v1/audio.onnx.data").exists());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn http_404_maps_to_not_found_kind_and_retry_hint_without_restart_or_loop() {
        let base = temp_dir("notfound");
        let (bytes, digests) = sample_files();
        let files = specs(&digests, (bytes[0].len() as u64, bytes[1].len() as u64));
        let srv = start_server(std::collections::HashMap::new(), false);
        let data = base.join("profile");
        let err = ensure_files(None, &data, &srv.url, &files, &mut |_, _| {}).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::NotFound, "404 должен распознаваться как NotFound: {err}");
        let hint = retry_hint(&err);
        assert!(hint.contains("404"), "в подсказке должен быть код 404: {hint}");
        assert!(hint.contains("Повторить"), "подсказка должна вести к кнопке повтора: {hint}");
        assert!(!hint.contains("перезапустите"), "перезапуск больше не нужен: {hint}");
        assert_eq!(srv.hits.load(std::sync::atomic::Ordering::SeqCst), 1, "нет цикла автоперекачки при 404");
        assert!(part_files(&data.join("models/onnx-v1")).is_empty(), "остались .part файлы");
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn retry_takes_rest_from_legacy_without_redownloading_first_file() {
        let base = temp_dir("retry-legacy");
        let (bytes, digests) = sample_files();
        let files = specs(&digests, (bytes[0].len() as u64, bytes[1].len() as u64));
        // Сервер отдаёт только audio.onnx: граф скачивается, тяжёлые веса упираются в 404.
        let mut partial = std::collections::HashMap::new();
        partial.insert("audio.onnx", bytes[0].clone());
        let srv_partial = start_server(partial, false);
        let data = base.join("profile");
        assert!(ensure_files(None, &data, &srv_partial.url, &files, &mut |_, _| {}).is_err());
        assert_eq!(srv_partial.hits.load(std::sync::atomic::Ordering::SeqCst), 2);
        drop(srv_partial);

        // Веса лежат локально в старой папке установки — повтор не должен трогать сеть вовсе.
        let legacy = base.join("legacy-models");
        fs::create_dir_all(&legacy).unwrap();
        fs::write(legacy.join("audio.onnx"), &bytes[0]).unwrap();
        fs::write(legacy.join("audio.onnx.data"), &bytes[1]).unwrap();
        let srv_empty = start_server(std::collections::HashMap::new(), false);
        let dir = ensure_files(Some(&legacy), &data, &srv_empty.url, &files, &mut |_, _| {}).unwrap();
        assert_eq!(fs::read(dir.join("audio.onnx.data")).unwrap(), bytes[1]);
        assert_eq!(srv_empty.hits.load(std::sync::atomic::Ordering::SeqCst), 0, "повтор закачал уже имеющееся по сети");
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn retry_hint_for_corrupted_download_and_network_failure_points_to_retry_button() {
        let corrupt = io::Error::new(io::ErrorKind::InvalidData, "audio.onnx.data: SHA256 не совпал");
        let hint_c = retry_hint(&corrupt);
        assert!(hint_c.contains("Повторить") && hint_c.contains("повреждена"), "{hint_c}");
        assert!(!hint_c.contains("перезапустите"), "{hint_c}");
        let net = io::Error::new(io::ErrorKind::ConnectionReset, "ошибка соединения");
        let hint_n = retry_hint(&net);
        assert!(hint_n.contains("Повторить") && hint_n.contains("интернет"), "{hint_n}");
        assert!(!hint_n.contains("перезапустите"), "{hint_n}");
    }
}
