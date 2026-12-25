# Mango Music Installer and Uninstall Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Brand the current-user NSIS installer and make uninstall preserve data by default with safe opt-in profile deletion.

**Architecture:** Extend Tauri's existing NSIS hooks, replacing the broad recursive deletion with narrowly allowlisted owned profile paths. Keep downloaded music, archives and external data independent from the profile-removal option.

**Tech Stack:** Tauri 2, NSIS, existing release tooling and disposable Windows integration fixtures.

**Spec:** `docs/superpowers/specs/2026-12-23-profile-updates-design.md`

## Global Constraints

- Never touch installed user data; integration tests run only against disposable directories/VM.
- Preserve current-user install mode and existing uncommitted changes.
- Upgrade, repair, cancel and silent uninstall must not remove profile.
- Default uninstall preserves profile and downloaded music; explicit profile cleanup never removes user archives or audio.
- Reject junction/symlink redirection at every deletion path segment; uncertain path means preserve data.
- No new installer engine or dependency without demonstrated need.

## Review Focus

- Profile directory shares a parent with fallback library: removal must keep the library.
- Junction/symlink at root or nested path: sentinel outside root remains untouched.
- Upgrade and silent uninstall: checkbox logic never deletes profile.
- User archive in a nonstandard selected folder: never deleted.
- High-DPI and long Russian strings: controls remain visible and keyboard reachable.

---

### Task 1: Safe deletion semantics

**Files:** modify `web/src-tauri/installer-hooks.nsh`; create disposable NSIS hook tests.

- [ ] Add failing tests for default preserve, explicit profile-only cleanup, upgrade/repair/silent paths and link refusal.
- [ ] Inspect actual Tauri NSIS checkbox variables and package hook order; ensure one prompt only.
- [ ] Replace recursive whole-parent deletion with allowlisted profile subpaths and per-segment link checks.
- [ ] Run NSIS fixture against temporary directories and verify sentinels for library, user archive and linked external path survive.

### Task 2: Installer experience and isolated integration

**Files:** modify `web/src-tauri/tauri.conf.json`, NSIS assets/hooks and `tools/build-release.mjs` as needed.

- [ ] Test page labels/version and accessibility at 100%, 150%, 200% scaling and long Russian strings.
- [ ] Add Mango branding and clear new-install/update-with-data-preserved wording using supported hooks.
- [ ] Build local NSIS installer; do not run it against current install.
- [ ] In disposable Windows environment test install, upgrade, repair, cancel, ordinary uninstall, explicit profile cleanup, silent uninstall and reinstall; verify all sentinel files.

