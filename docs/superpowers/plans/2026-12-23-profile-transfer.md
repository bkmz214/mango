# Mango Music Profile Transfer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Export, inspect and restore a user's Mango profile as a safe `.mango` archive.

**Architecture:** Explicitly enumerate profile data from Hub and WebView and serialize a versioned archive without copying whole application directories. Validate and stage restores before replacing either store; keep music optional and separate.

**Tech Stack:** Tauri 2, Rust, existing archive/database crates, TypeScript, React/Vitest.

**Spec:** `docs/superpowers/specs/2026-12-23-profile-updates-design.md`

## Global Constraints

- Only isolated profiles and disposable test data; do not replace installed application or touch user profile/library data.
- No publishing, external account setup, or real secrets.
- Archive contains explicit allowed records only; never include credentials, cookies, machine paths, or caches.
- Reject invalid paths, links, duplicate entries, unsupported schema, oversized archives, and checksum mismatches before writing.
- Preserve all existing uncommitted work and use existing dependencies unless a demonstrated need requires otherwise.
- User-created archives are not automatically deleted by Mango.

## Review Focus

- Concurrent Hub/WebView writes during export: assert a consistent snapshot.
- Traversal, links, duplicates, checksum failure and expansion bomb: assert refusal before writes.
- Missing local audio or changed track-version identity: assert data remains truthful and is never silently remapped.
- Restore failure between stores: assert both prior stores are recoverable.
- Cancellation and disk-full during export: assert any prior archive remains unchanged.

---

### Task 1: Inventory and snapshot boundary

**Files:** `docs/superpowers/specs/2026-12-23-profile-updates-design.md`, existing Hub/client tests.

**Interfaces:** Exact allowlist of Hub records/files, WebView keys, stable recording identity and owned-audio mapping. Distinguish recommendation/profile state from rebuildable catalogue/cache files and preserve cross-references.

- [ ] Inspect profile paths, every top-level `DATA_DIR` file, schema, localStorage writers, download ownership and relevant tests. Explicitly decide treatment of `catalog.db`, `library-vectors.json`, `seed-vectors.json`, mutable Hub JSON and running-service write consistency. Confirmed WebView keys include history, online likes, EQ, quality, crossfade, theme, recent searches, pinned playlists/collections; explicitly exclude ephemeral wave seed/scope and onboarding skip flags.
- [ ] Record exact sources/exclusions in spec; test baseline Hub/history/likes.

### Task 2: Archive core

**Files:** create `web/src-tauri/src/profile_archive.rs`; modify `web/src-tauri/src/lib.rs`; test in Rust module.

**Interfaces:** `inspect_archive(path: &Path) -> Result<ArchiveSummary, ArchiveError>`; `export_profile(request: ExportRequest) -> Result<PathBuf, ArchiveError>`; `restore_profile(path: &Path, mode: RestoreMode) -> Result<RestoreSummary, ArchiveError>`.

- [ ] Add failing tests for format version, SHA-256 manifest checks, duplicates, path escape and size limits; verify red.
- [ ] Implement bounded streaming export, temp-file publication and preflight-only inspect; verify green.
- [ ] Add staging and recovery journal for Hub+WebView restore; test injected failure between replacements restores both prior states.
- [ ] Test cancellation, disk full, corrupt archive and no-overwrite behavior.

### Task 3: Profile UI and end-to-end acceptance

**Files:** create `web/src/mango/ProfileBackup.tsx` and test; modify `web/src/mango/App2.tsx`, `web/src/api.ts`, Tauri commands.

- [ ] Test settings entry, preflight summary, opt-in audio, explicit replace warning and cancel.
- [ ] Implement UI; audio is off by default and its measured size appears before export.
- [ ] Test restore before onboarding and failure/cancel preservation.
- [ ] On disposable source/destination profiles, compare likes, history, playlist order, taste/version signals, secrets exclusion, and audio checksums with/without audio.
- [ ] Run relevant Rust and client tests plus production build.
