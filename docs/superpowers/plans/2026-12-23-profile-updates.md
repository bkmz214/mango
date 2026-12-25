# Mango Music Profile, Updates, and Installer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Safely back up and transfer Mango profiles, install signed updates with one rollback copy, and clarify installer/uninstaller behavior.

**Architecture:** Add a versioned archive service over explicitly enumerated Hub and WebView data, then build updater safety around verified profile snapshots and a single application backup. Keep user library separate. Customize the existing Tauri NSIS flow without adding a second installer engine.

**Tech Stack:** Tauri 2, Rust, NSIS, TypeScript, existing React/Vitest client, Node release tooling.

**Spec:** `docs/superpowers/specs/2026-12-23-profile-updates-design.md`

## Global Constraints

- Work only in isolated profiles and disposable Windows environments; never replace the installed app or touch user profile/library data.
- Do not publish releases or configure real GitHub credentials in this implementation.
- Streaming archive, explicit allowlist, SHA-256 manifest, path and expansion limits; no archive extraction before validation.
- Preserve current branch and all pre-existing uncommitted files.
- Update-time profile archives exclude audio; opt-in transfer archives may include library-owned audio.
- Downloads and user-created archives survive uninstall, including profile cleanup.
- New dependencies require demonstrated need; prefer existing crates and Tauri APIs.
- Automated browser checks run muted; no test playback.

## Review Focus

- Hub and WebView snapshots taken during pending writes: test a write racing with export and verify a consistent snapshot.
- Malicious or oversized `.mango` archive paths, duplicate entries and expansion bomb: test rejection before filesystem writes.
- Existing DB rows with differing track-version IDs or missing local audio: test mapping and never falsely mark missing audio downloaded.
- Update cancellation, invalid signature and insufficient disk space: test old app/profile remain usable.
- Uninstaller path redirected by junction/symlink: test it refuses deletion and preserves outside sentinel data.

---

### Task 1: Map and lock profile data sources

**Files:**
- Modify: `docs/superpowers/specs/2026-12-23-profile-updates-design.md`
- Test: existing Hub and client tests named in this task

**Interfaces:**
- Produces a reviewed source inventory for archive tasks: exact Hub files/tables, WebView keys, library ownership rules, and stable track-version identifiers.

- [ ] **Step 1: Inspect `data_dir`, Hub storage, WebView localStorage writes, library path selection, installer hooks, and current schema tests.**
- [ ] **Step 2: Write source inventory and excluded secrets to the spec.**
- [ ] **Step 3: Run the existing tests for Hub storage and history/likes; record their commands and baseline.**

### Task 2: Archive format and preflight validation

**Files:**
- Create: `web/src-tauri/src/profile_archive.rs`
- Modify: `web/src-tauri/src/lib.rs`
- Test: `web/src-tauri/src/profile_archive.rs` unit tests

**Interfaces:**
- `inspect_archive(path: &Path) -> Result<ArchiveSummary, ArchiveError>`
- `export_profile(request: ExportRequest) -> Result<PathBuf, ArchiveError>`
- `restore_profile(path: &Path, mode: RestoreMode) -> Result<RestoreSummary, ArchiveError>`

- [ ] **Step 1: Test `.mango` manifest parsing, checksums, unsupported versions, duplicate paths and size/expansion limits.**
- [ ] **Step 2: Run Rust unit tests and confirm each malformed archive is rejected before writes.**
- [ ] **Step 3: Implement bounded streaming ZIP read/write using existing dependencies only.**
- [ ] **Step 4: Test atomic export through temp file, checksum verification, cancellation cleanup and no overwrite of prior archive.**
- [ ] **Step 5: Implement restore staging and transaction journal with rollback before app startup.**
- [ ] **Step 6: Test failure between Hub and WebView replacement restores both prior snapshots.**

### Task 3: UI and snapshot wiring

**Files:**
- Create: `web/src/mango/ProfileBackup.tsx`
- Create: `web/src/mango/ProfileBackup.test.tsx`
- Modify: `web/src/mango/App2.tsx`
- Modify: `web/src/api.ts`
- Modify: `web/src-tauri/src/lib.rs`

**Interfaces:**
- Tauri commands match the Rust archive service request and summary types; frontend maps typed failures to actionable Russian messages.

- [ ] **Step 1: Test settings entry, export options, archive preflight summary, explicit replacement warning and cancellation.**
- [ ] **Step 2: Run the new client test and confirm expected failures.**
- [ ] **Step 3: Add Tauri commands and settings UI; default audio export off and show measured size before including it.**
- [ ] **Step 4: Test import before onboarding and preservation of existing profile when restore is cancelled or invalid.**
- [ ] **Step 5: Run client tests and production build.**

### Task 4: Signed updater and version/change display

**Files:**
- Modify: `web/src-tauri/Cargo.toml`
- Modify: `web/src-tauri/tauri.conf.json`
- Modify: `web/src-tauri/src/lib.rs`
- Create: `web/src/mango/Updates.tsx`
- Create: `web/src/mango/Updates.test.tsx`
- Modify: `web/src/mango/App2.tsx`
- Modify: `tools/build-release.mjs`

**Interfaces:**
- UI reports installed version, release version, notes as text, size, platform and signature failure distinctly.

- [ ] **Step 1: Inspect installed Tauri updater crate/API versions and exact NSIS signing support; do not add real secrets.**
- [ ] **Step 2: Test that missing endpoint/key disables install and invalid signatures never reach installer invocation.**
- [ ] **Step 3: Add updater with public key and endpoint placeholders supplied only at build time; make the app refuse update when absent.**
- [ ] **Step 4: Test stable-only release selection, throttled check, notes rendered as text, defer action and installed version display.**
- [ ] **Step 5: Run Rust tests, client tests and offline build.**

### Task 5: Safe update snapshot and one-version rollback

**Files:**
- Create: `web/src-tauri/src/update_safety.rs`
- Modify: `web/src-tauri/src/lib.rs`
- Modify: `tools/build-release.mjs`
- Test: `web/src-tauri/src/update_safety.rs` unit tests

**Interfaces:**
- `prepare_update() -> Result<UpdateReceipt, UpdateSafetyError>`
- `verify_install(receipt: &UpdateReceipt) -> Result<(), UpdateSafetyError>`
- `rollback(receipt: &UpdateReceipt) -> Result<RollbackReceipt, UpdateSafetyError>`

- [ ] **Step 1: Test preflight fails closed on low disk space, failed profile snapshot, invalid signature and missing rollback target.**
- [ ] **Step 2: Run tests to verify preflight failures do not alter the installed-version fixture or profile fixture.**
- [ ] **Step 3: Implement one previous application bundle plus update-time profile snapshot, excluding audio/library/cache.**
- [ ] **Step 4: Test successful launch confirmation, rollback with compatible current profile, and explicit warning before restoring an older profile.**
- [ ] **Step 5: Test seven-day cleanup, interruption recovery, displayed disk usage and cleanup preserving user archives and library.**

### Task 6: NSIS branding and safe uninstall choice

**Files:**
- Modify: `web/src-tauri/installer-hooks.nsh`
- Modify: `web/src-tauri/tauri.conf.json`
- Create: `web/src-tauri/installer/` only if Tauri template hooks cannot meet the approved design
- Test: new disposable NSIS integration fixture and path guard tests

**Interfaces:**
- Default uninstall preserves profile and downloaded music; explicit checked option removes profile data only after confirmation.

- [ ] **Step 1: Test profile directory deletion rejects directory links at every path segment and never recursively deletes a parent containing library.**
- [ ] **Step 2: Run the NSIS hook test fixture against temporary directories and sentinel files.**
- [ ] **Step 3: Replace current whole-`%LOCALAPPDATA%\MangoMusic` deletion with allowlisted profile components and default-preserve checkbox.**
- [ ] **Step 4: Test upgrade, repair, cancel, silent uninstall, ordinary uninstall, explicit cleanup and reinstall in a disposable Windows VM.**
- [ ] **Step 5: Add Mango branding, keyboard-accessible controls and truthful progress using supported NSIS hooks.**
- [ ] **Step 6: Inspect screenshots at 100%, 150%, 200% scaling and long Russian strings.**

### Task 7: End-to-end isolated acceptance and review

**Files:**
- Modify: relevant test fixtures and release checks only

**Interfaces:**
- No external release or installed-user mutation; output is test evidence and a local build artifact.

- [ ] **Step 1: Create disposable source and destination profiles with local and online likes, history, playlists, version preferences, downloaded metadata and sentinel files.**
- [ ] **Step 2: Export/import with and without audio; compare source and destination records, audio checksums and excluded secrets.**
- [ ] **Step 3: Exercise signed updater with local test keys: valid, invalid, offline, cancelled, low-space, failed first launch and rollback.**
- [ ] **Step 4: Exercise NSIS install/update/uninstall paths in disposable Windows VM and verify every sentinel.**
- [ ] **Step 5: Run all relevant Rust/Hub/client tests, production build, final diff review and provide measured storage use.**
