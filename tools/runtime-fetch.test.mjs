import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runtimeStatus, downloadPlan, readManifest, installDir, paths, PY_VERSION } from './fetch-runtime.mjs';

/** Пустая папка комплекта: как у друга, который только поставил приложение. */
function freshDir() {
  return mkdtempSync(join(tmpdir(), 'mango-runtime-'));
}

test('runtimeStatus: пустая папка — ничего не установлено, всё в missing', () => {
  const dir = freshDir();
  const st = runtimeStatus({ dir });
  assert.equal(st.ffmpeg.installed, false);
  assert.equal(st.python.installed, false);
  assert.equal(st.ytdlp.installed, false);
  assert.deepEqual(st.missing, ['ffmpeg', 'python']);
  rmSync(dir, { recursive: true, force: true });
});

test('runtimeStatus: находит готовый комплект и отдаёт версии', () => {
  const dir = freshDir();
  const p = paths(dir);
  writeFileSync(p.ffmpeg, 'x');
  writeFileSync(p.ffprobe, 'x');
  mkdirSync(join(dir, 'python'), { recursive: true });
  writeFileSync(p.python, 'x');
  mkdirSync(p.ytDlp, { recursive: true });
  writeFileSync(p.manifest, JSON.stringify({ ffmpeg: '9.0.2', python: PY_VERSION }));
  const st = runtimeStatus({ dir });
  assert.equal(st.ffmpeg.installed, true);
  assert.equal(st.ffmpeg.version, '9.0.2');
  assert.equal(st.python.installed, true);
  assert.equal(st.python.version, PY_VERSION);
  assert.equal(st.ytdlp.installed, true);
  assert.deepEqual(st.missing, []);
  rmSync(dir, { recursive: true, force: true });
});

test('runtimeStatus: ffmpeg без ffprobe не считается установленным', () => {
  const dir = freshDir();
  writeFileSync(paths(dir).ffmpeg, 'x');
  assert.equal(runtimeStatus({ dir }).ffmpeg.installed, false, 'нужны оба бинарника');
  rmSync(dir, { recursive: true, force: true });
});

test('runtimeStatus: python без yt-dlp — missing только ytdlp', () => {
  const dir = freshDir();
  const p = paths(dir);
  mkdirSync(join(dir, 'python'), { recursive: true });
  writeFileSync(p.python, 'x');
  assert.deepEqual(runtimeStatus({ dir }).missing, ['ffmpeg', 'ytdlp']);
  rmSync(dir, { recursive: true, force: true });
});

test('manifest: битый файл не роняет, читается как пустой', () => {
  const dir = freshDir();
  writeFileSync(paths(dir).manifest, '{ битый json');
  assert.deepEqual(readManifest(dir), {});
  rmSync(dir, { recursive: true, force: true });
});

test('downloadPlan: при рабочем комплекте в системе качать нечего', () => {
  // На машине разработчика bin/ с ffmpeg и Python уже есть — это и есть
  // «в системе есть пригодное», поэтому своя копия в runtime не нужна.
  const dir = freshDir();
  const { plan } = downloadPlan({ dir });
  assert.deepEqual(plan, [], 'есть чем пользоваться — не качаем 250 МБ');
  rmSync(dir, { recursive: true, force: true });
});

test('downloadPlan: готовый комплект в своей папке — план пуст', () => {
  const dir = freshDir();
  const p = paths(dir);
  writeFileSync(p.ffmpeg, 'x');
  writeFileSync(p.ffprobe, 'x');
  mkdirSync(join(dir, 'python'), { recursive: true });
  writeFileSync(p.python, 'x');
  mkdirSync(p.ytDlp, { recursive: true });
  assert.deepEqual(downloadPlan({ dir }).plan, []);
  rmSync(dir, { recursive: true, force: true });
});

test('installDir: по умолчанию LOCALAPPDATA, а не папка приложения', () => {
  const dir = installDir();
  if (process.env.LOCALAPPDATA) {
    assert.match(dir.replace(/\\/g, '/'), /MangoMusic\/runtime$/, 'обновление не должно затирать бинарники');
    assert.ok(!dir.includes('musichub'), 'не внутри дерева проекта');
  }
});

test('paths: все файлы комплекта лежат в одной папке', () => {
  const p = paths('C:/x/runtime');
  for (const key of ['ffmpeg', 'ffprobe', 'python', 'ytDlp', 'manifest']) {
    assert.ok(p[key].replace(/\\/g, '/').startsWith('C:/x/runtime'), key + ' вне папки');
  }
});
