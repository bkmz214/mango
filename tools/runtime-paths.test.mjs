import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectFfmpeg, detectFfprobe, runtimeDir, bundledPython } from './config.mjs';

test('detectFfmpeg: своя сборка в bin/ важнее системной', () => {
  const ff = detectFfmpeg();
  // В репозитории bin/ffmpeg.exe ставится tools/fetch-runtime.mjs.
  assert.ok(ff, 'ffmpeg найден');
  // Имя корневой папки репозитория может быть разным (mango-fix-2.0.52,
  // musichub, релизный junction) — проверяем именно bin/ffmpeg.exe проекта.
  assert.match(ff.replace(/\\/g, '/'), /\/bin\/ffmpeg\.exe$/, 'берём свою сборку, а не C:\\ffmpeg');
});

test('detectFfprobe: ffprobe лежит рядом с ffmpeg', () => {
  const probe = detectFfprobe();
  assert.ok(probe);
  assert.match(probe.replace(/\\/g, '/'), /bin\/ffprobe\.exe$/);
});

test('runtimeDir: бинарники приложения живут в MangoMusic/runtime', () => {
  const dir = runtimeDir();
  if (!process.env.LOCALAPPDATA) return assert.equal(dir, '');
  assert.match(dir.replace(/\\/g, '/'), /MangoMusic\/runtime$/);
});

test('bundledPython: встроенный Python найден в bin/python', () => {
  const py = bundledPython();
  assert.ok(py, 'встроенный Python на месте — его ставит tools/fetch-runtime.mjs');
  assert.match(py.replace(/\\/g, '/'), /bin\/python\/python\.exe$/);
});
