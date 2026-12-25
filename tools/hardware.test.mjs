import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { detectGpus, recommendFor, fmtHours, detectHardware, optionsFor, detectDisk, fingerprint, upgradeBanner, readHwState, writeHwState, hardwareReport, hasTorch, gpuDir, hwStateFile,
} from './hardware.mjs';
import { DATA_DIR } from './config.mjs';

test('detectGpus: разбирает вывод nvidia-smi', () => {
  const run = () => 'NVIDIA GeForce GTX 1650, 4096\nNVIDIA GeForce RTX 5070, 12227\n';
  const gpus = detectGpus({ run });
  assert.equal(gpus.length, 2);
  assert.deepEqual(gpus[0], { name: 'NVIDIA GeForce GTX 1650', vramMb: 4096 });
  assert.deepEqual(gpus[1], { name: 'NVIDIA GeForce RTX 5070', vramMb: 12227 });
});

test('detectGpus: пустой вывод и мусор дают пустой список', () => {
  assert.deepEqual(detectGpus({ run: () => '' }), []);
  assert.deepEqual(detectGpus({ run: () => '   \n\n' }), []);
});

test('detectGpus: падение nvidia-smi — это «нет GPU», а не исключение', () => {
  const run = () => { throw new Error('nvidia-smi не найден'); };
  assert.deepEqual(detectGpus({ run }), []);
});

test('recommendFor: GPU 4 ГБ+ и torch → путь torch, полный трек', () => {
  const r = recommendFor({ cores: 16, ramGb: 32, gpus: [{ name: 'GTX 1650', vramMb: 4096 }], torch: true, onnx: true });
  assert.equal(r.backend, 'torch');
  assert.equal(r.clips, 0, '0 = весь трек, а не 5 клипов');
  // Засев ограничен SEED_TARGET: карточка не обещает больше, чем делает засев.
  assert.equal(r.seedTracks, 2000);
  assert.match(r.why, /GTX 1650/);
});

test('recommendFor: GPU без torch → ONNX на CPU, карта названа в why', () => {
  const r = recommendFor({ cores: 16, ramGb: 32, gpus: [{ name: 'RTX 3060', vramMb: 12288 }], torch: false, onnx: true });
  assert.equal(r.backend, 'onnx');
  assert.equal(r.clips, 5);
  assert.match(r.why, /быстрый режим не установлен/);
});

test('recommendFor: карта меньше 4 ГБ не считается игровой', () => {
  const r = recommendFor({ cores: 8, ramGb: 16, gpus: [{ name: 'GT 1030', vramMb: 2048 }], torch: true, onnx: true });
  assert.equal(r.backend, 'onnx', '2 ГБ VRAM не хватит на 1.35 ГБ модели с запасом');
  assert.equal(r.gpu, '', 'слабую карту в рекомендации не упоминаем');
});

test('recommendFor: без модели эмбеддинг честно недоступен', () => {
  const r = recommendFor({ cores: 8, ramGb: 16, gpus: [], torch: false, onnx: false });
  assert.equal(r.backend, 'none');
  assert.equal(r.seedTracks, 0);
  assert.match(r.why, /audio\.onnx/);
});

test('recommendFor: слабая машина получает меньший каталог', () => {
  const weak = recommendFor({ cores: 4, ramGb: 8, gpus: [], torch: false, onnx: true });
  const strong = recommendFor({ cores: 16, ramGb: 32, gpus: [], torch: false, onnx: true });
  assert.equal(weak.seedTracks, 1500);
  // Каталог засева ограничен SEED_TARGET: карточка не обещает больше, чем делает засев.
  assert.equal(strong.seedTracks, 2000);
  assert.ok(weak.catalogPerTrackSec > strong.catalogPerTrackSec, 'меньше потоков — дольше на трек');
});

test('recommendFor: потоки ограничены 8 и не падают ниже 2', () => {
  const many = recommendFor({ cores: 64, ramGb: 64, gpus: [], torch: false, onnx: true });
  const one = recommendFor({ cores: 1, ramGb: 4, gpus: [], torch: false, onnx: true });
  assert.equal(many.threads, 8);
  assert.equal(one.threads, 2);
});

test('recommendFor: оценки времени положительные и растут с числом треков', () => {
  const r = recommendFor({ cores: 8, ramGb: 16, gpus: [], torch: false, onnx: true });
  assert.ok(r.catalogPerTrackSec > 0);
  assert.ok(r.fullTrackSec > r.catalogPerTrackSec, 'свой файл дольше превью: 5 клипов против одного');
  // Цель засева ограничена SEED_TARGET, а не «сильное железо = 2500».
  assert.match(r.eta, /каталог 2000/);
});

test('fmtHours: секунды, минуты, часы', () => {
  assert.equal(fmtHours(30), '30 с');
  assert.equal(fmtHours(90), '2 мин');
  assert.equal(fmtHours(7200), '2 ч');
  assert.equal(fmtHours(0), '0 с');
});

test('detectHardware: инъекция даёт полную картину без обращения к системе', () => {
  const hw = detectHardware({
    cpus: [{ model: '  Intel(R) Core(TM) i5-13400F  ' }],
    totalmem: 16 * 1024 ** 3,
    gpus: [],
    torch: false,
    onnx: true,
    ffmpeg: true,
  });
  assert.equal(hw.cpu, 'Intel(R) Core(TM) i5-13400F');
  assert.equal(hw.cores, 1);
  assert.equal(hw.ramGb, 16);
  assert.equal(hw.onnx, true);
});

// --- варианты установки, место на диске, плашка апгрейда ---

test('optionsFor: без видеокарты torch недоступен и объясняет почему', () => {
  const hw = { cores: 8, ramGb: 16, gpus: [], torch: false, onnx: true, disk: { freeGb: 100 } };
  const opts = optionsFor(hw);
  const torch = opts.find((o) => o.id === 'torch');
  assert.equal(torch.available, false);
  assert.equal(torch.installed, false);
  assert.match(torch.reason, /Нужна NVIDIA/);
});

test('optionsFor: мощная карта делает torch доступным', () => {
  const hw = { cores: 16, ramGb: 32, gpus: [{ name: 'RTX 3060', vramMb: 12288 }], torch: false, onnx: true, disk: { freeGb: 100 } };
  const torch = optionsFor(hw).find((o) => o.id === 'torch');
  assert.equal(torch.available, true);
  assert.equal(torch.installed, false);
  assert.match(torch.reason, /подходит/);
  assert.equal(torch.downloadMb, 2730, 'размер скачивания реальный, не догадка');
});

test('optionsFor: карта меньше порога не открывает torch', () => {
  const hw = { cores: 8, ramGb: 16, gpus: [{ name: 'GT 1030', vramMb: 2048 }], torch: false, onnx: true, disk: { freeGb: 100 } };
  assert.equal(optionsFor(hw).find((o) => o.id === 'torch').available, false);
});

test('optionsFor: мало места — предлагать установку нельзя', () => {
  const hw = { cores: 16, ramGb: 32, gpus: [{ name: 'RTX 3060', vramMb: 12288 }], torch: false, onnx: true, disk: { freeGb: 2 } };
  const torch = optionsFor(hw).find((o) => o.id === 'torch');
  assert.equal(torch.available, false);
  assert.match(torch.reason, /места/);
});

test('optionsFor: уже установленный torch не требует места', () => {
  const hw = { cores: 16, ramGb: 32, gpus: [{ name: 'RTX 3060', vramMb: 12288 }], torch: true, onnx: true, disk: { freeGb: 1 } };
  const torch = optionsFor(hw).find((o) => o.id === 'torch');
  assert.equal(torch.installed, true);
  assert.equal(torch.available, true);
});

test('optionsFor: ONNX отдаётся всегда первым и без скачивания', () => {
  const hw = { cores: 4, ramGb: 8, gpus: [], torch: false, onnx: true, disk: { freeGb: 50 } };
  const [onnx] = optionsFor(hw);
  assert.equal(onnx.id, 'onnx');
  assert.equal(onnx.downloadMb, 0);
  assert.equal(onnx.installed, true);
});

test('detectDisk: сбой statfs даёт null, а не 0', () => {
  const d = detectDisk({ statfs: () => { throw new Error('нет доступа'); } });
  assert.equal(d.freeGb, null);
  assert.equal(d.totalGb, null);
});

test('detectDisk: считает гигабайты из блоков', () => {
  const d = detectDisk({ statfs: () => ({ bfree: 100e9 / 4096, bsize: 4096, blocks: 500e9 / 4096 }) });
  assert.equal(d.freeGb, 100);
  assert.equal(d.totalGb, 500);
});

test('fingerprint: различает разные карты и отсутствие карты', () => {
  assert.equal(fingerprint({ gpus: [] }), 'no-gpu');
  assert.equal(fingerprint({ gpus: [{ name: 'GTX 1650', vramMb: 4096 }] }), 'GTX 1650:4096');
  assert.notEqual(
    fingerprint({ gpus: [{ name: 'GTX 1650', vramMb: 4096 }] }),
    fingerprint({ gpus: [{ name: 'RTX 5070', vramMb: 12227 }] }),
  );
});

test('upgradeBanner: без прошлого состояния не показывается', () => {
  const hw = { gpus: [{ name: 'RTX 3060', vramMb: 12288 }], torch: false };
  assert.equal(upgradeBanner(hw, {}), null);
});

test('upgradeBanner: появилась карта — плашка есть', () => {
  const hw = { gpus: [{ name: 'RTX 3060', vramMb: 12288 }], torch: false };
  const b = upgradeBanner(hw, { fingerprint: 'no-gpu' });
  assert.ok(b);
  assert.match(b.text, /RTX 3060/);
  assert.equal(b.vramGb, 12);
  assert.equal(b.downloadMb, 2730);
});

test('upgradeBanner: та же карта второй раз — плашки нет', () => {
  const hw = { gpus: [{ name: 'RTX 3060', vramMb: 12288 }], torch: false };
  assert.equal(upgradeBanner(hw, { fingerprint: 'RTX 3060:12288' }), null);
});

test('upgradeBanner: torch уже стоит — предлагать нечего', () => {
  const hw = { gpus: [{ name: 'RTX 3060', vramMb: 12288 }], torch: true };
  assert.equal(upgradeBanner(hw, { fingerprint: 'no-gpu' }), null);
});

test('upgradeBanner: карта не подходит — плашки нет', () => {
  const hw = { gpus: [{ name: 'GT 1030', vramMb: 2048 }], torch: false };
  assert.equal(upgradeBanner(hw, { fingerprint: 'no-gpu' }), null);
});

test('readHwState/writeHwState: пишут и читают состояние', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mango-hw-'));
  const file = join(dir, 'hardware.json');
  assert.deepEqual(readHwState({ file }), {});
  writeHwState({ fingerprint: 'GTX 1650:4096' }, { file });
  writeHwState({ seenAt: '2026-11-30' }, { file });
  const st = readHwState({ file });
  assert.equal(st.fingerprint, 'GTX 1650:4096', 'второй write не должен затирать первый ключ');
  assert.equal(st.seenAt, '2026-11-30');
  rmSync(dir, { recursive: true, force: true });
});

test('hardwareReport: persist:false не пишет в data/', () => {
  const r = hardwareReport({
    cpus: [{ model: 'x' }], totalmem: 8 * 1024 ** 3, gpus: [], torch: false, onnx: true,
    ffmpeg: true, disk: { freeGb: 50 }, prev: {}, persist: false,
  });
  assert.equal(r.recommendation.backend, 'onnx');
  assert.equal(r.banner, null);
  assert.ok(Array.isArray(r.options));
});


// --- torch ставится в отдельную папку, рабочий venv не трогаем ---

test('gpuDir: быстрый режим живёт отдельно от рабочего venv', () => {
  const root = mkdtempSync(join(tmpdir(), 'mango-hw-gpu-'));
  const dir = gpuDir({ root });
  assert.equal(dir, join(root, 'embedder', '.venv-gpu'));
  assert.ok(!dir.includes(join('.venv', 'Lib')), 'это не рабочий venv');
  rmSync(root, { recursive: true, force: true });
});

test('hasTorch: находит torch в отдельной папке', () => {
  const root = mkdtempSync(join(tmpdir(), 'mango-hw-gpu2-'));
  mkdirSync(join(gpuDir({ root }), 'torch'), { recursive: true });
  assert.equal(hasTorch({ root }), true);
  rmSync(root, { recursive: true, force: true });
});

test('hasTorch: старые сборки с torch в рабочем venv тоже считаются установленными', () => {
  const root = mkdtempSync(join(tmpdir(), 'mango-hw-gpu3-'));
  mkdirSync(join(root, 'embedder', '.venv', 'Lib', 'site-packages', 'torch'), { recursive: true });
  assert.equal(hasTorch({ root }), true);
  rmSync(root, { recursive: true, force: true });
});

test('состояние железа: пишется в папку данных, а не рядом с exe', () => {
  // Рядом с exe писать нельзя (Program Files), поэтому файл обязан лежать в DATA_DIR.
  assert.equal(dirname(hwStateFile()), DATA_DIR);
});

test('hasTorch: пустая папка установки не выдаёт себя за torch', () => {
  const root = mkdtempSync(join(tmpdir(), 'mango-hw-gpu4-'));
  mkdirSync(gpuDir({ root }), { recursive: true });
  assert.equal(hasTorch({ root }), false);
  rmSync(root, { recursive: true, force: true });
});
test('onnx-модель: находится в профиле data/models/onnx-v1 без папки установки и в legacy', () => {
  const base = mkdtempSync(join(tmpdir(), 'mango-hw-onnx-'));
  const root = join(base, 'install');
  const data = join(base, 'data');
  mkdirSync(root, { recursive: true });
  mkdirSync(join(data, 'models', 'onnx-v1'), { recursive: true });
  writeFileSync(join(data, 'models', 'onnx-v1', 'audio.onnx'), 'onnx');
  const check = () => detectHardware({ root, data, gpus: [], torch: false }).onnx;
  assert.equal(check(), true);
  rmSync(join(data, 'models', 'onnx-v1'), { recursive: true, force: true });
  assert.equal(check(), false);
  mkdirSync(join(root, 'embedder', 'models'), { recursive: true });
  writeFileSync(join(root, 'embedder', 'models', 'audio.onnx'), 'onnx');
  assert.equal(check(), true);
  rmSync(base, { recursive: true, force: true });
});
