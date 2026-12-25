# Mango Music Signed Updates and Rollback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show stable signed updates, protect the profile before replacing binaries, and retain one recoverable previous application version.

**Architecture:** Use Tauri's supported updater/signature verification. Run a fail-closed local preflight before installer launch, snapshot profile without audio, preserve one application bundle, then confirm launch or make rollback available.

**Tech Stack:** Tauri 2 updater, Rust, existing TypeScript/React/Vitest and Node release tooling.

**Spec:** `docs/superpowers/specs/2026-12-23-profile-updates-design.md`

## Global Constraints

- Do not publish, configure real signing secrets, or alter installed user application/profile.
- Keep private signing key outside repository, binary and logs; without endpoint/public key disable update clearly.
- Verify signatures before install; update profile snapshot excludes downloaded audio and user archives.
- Retain one previous app bundle for seven days after successful launch; no library/cache copies.
- Preserve all existing uncommitted work; only isolated profiles and local test keys.

## Review Focus

- Invalid signature, missing endpoint/key and wrong platform: no installer invocation.
- Low disk, snapshot failure or cancellation: old installation and profile unchanged.
- Failed first launch and incompatible profile schema: rollback keeps newer data or asks before restoring an older snapshot.
- Interruption at every transaction boundary: restart can safely complete or undo.
- Cleanup: never touches library, user archives, or paths outside managed rollback data.

---

### Task 1: Tauri updater and settings surface

**Files:** inspect/modify `web/src-tauri/Cargo.toml`, `web/src-tauri/tauri.conf.json`, `web/src-tauri/src/lib.rs`, `tools/build-release.mjs`; create `web/src/mango/Updates.tsx` and tests; modify `App2.tsx`.

**Interfaces:** UI shows installed version, release version, plain-text notes, size, platform and distinct signature errors.

- [ ] Inspect exact installed Tauri updater API and NSIS support; no real key.
- [ ] Write tests for missing config, invalid signature, stable-only selection, throttled check, notes-as-text and defer; verify red.
- [ ] Implement endpoint/public-key build-time config and fail-closed updater UI; verify green.
- [ ] Run Rust/client tests and offline build.

### Task 2: Snapshot, rollback and expiry

**Files:** create `web/src-tauri/src/update_safety.rs`; modify Tauri startup/update wiring and release build tooling.

**Interfaces:** `prepare_update() -> Result<UpdateReceipt, UpdateSafetyError>`; `verify_install(&UpdateReceipt) -> Result<(), UpdateSafetyError>`; `rollback(&UpdateReceipt) -> Result<RollbackReceipt, UpdateSafetyError>`.

- [ ] Test no-space, snapshot failure, invalid signature and missing rollback target preserve fixture state.
- [ ] Implement one previous application bundle plus profile-only snapshot, excluding music/library/cache.
- [ ] Test successful launch, interrupted update, rollback with compatible profile, and confirmation before older-profile restore.
- [ ] Test seven-day expiry, displayed disk use and preservation of user archives/library.
- [ ] Exercise valid/invalid local signatures, offline, cancel, low-space and failed-first-launch in disposable profile; run full relevant suites.

