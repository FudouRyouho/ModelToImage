import assert from 'node:assert/strict';
import { test } from 'node:test';
import type * as ConfigSlice from '../store/configSlince';
import { defaultConfig } from '../config/customConfig';
import {
  CONFIG_RANGES,
  findRangeError,
  gifQualityFromUi,
  gifQualityToUi,
  parseNumberInput,
  resolveMaxOutputSize,
  resolveProjectionAspect,
} from '../config/configRanges';

type Obj = Record<string, unknown>;
// Reads a nested value from loosely typed state by dotted path.
const at = (root: unknown, path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>((acc, key) => (acc as Obj | undefined)?.[key], root);
const put = (root: unknown, path: string, value: unknown) => {
  const keys = path.split('.');
  const last = keys.pop()!;
  (at(root, keys.join('.')) as Obj)[last] = value;
};

let counter = 0;
const loadSlice = async (stored?: string) => {
  const store = new Map<string, string>();
  if (stored !== undefined) store.set('appConfig', stored);
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  const specifier = `../store/configSlince.ts?ranges=${counter++}`;
  const mod = (await import(specifier)) as typeof ConfigSlice;
  return { mod, store };
};

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

void test('S5 ranges are defined once with exact values', () => {
  const r = CONFIG_RANGES;
  assert.deepEqual([r.fov.min, r.fov.max], [20, 120]);
  assert.deepEqual(
    [r.ambientIntensity.min, r.ambientIntensity.max, r.ambientIntensity.step],
    [0, 3, 0.05],
  );
  assert.deepEqual(
    [
      r.directionalIntensity.min,
      r.directionalIntensity.max,
      r.directionalIntensity.step,
    ],
    [0, 5, 0.1],
  );
  assert.deepEqual([r.totalFrames.min, r.totalFrames.max], [2, 360]);
  assert.deepEqual([r.fps.min, r.fps.max], [1, 50]);
  assert.deepEqual([r.outputSize.min, r.outputSize.max], [16, 1024]);
  assert.deepEqual([r.gifQuality.min, r.gifQuality.max], [1, 30]);
});

void test('gif quality UI is inverted: UI = 31 - stored', () => {
  assert.equal(gifQualityToUi(1), 30);
  assert.equal(gifQualityToUi(30), 1);
  assert.equal(gifQualityFromUi(30), 1);
  assert.equal(gifQualityFromUi(gifQualityToUi(10)), 10);
});

void test('parseNumberInput ignores empty and non-numeric input', () => {
  assert.deepEqual(parseNumberInput(''), { kind: 'ignore' });
  assert.deepEqual(parseNumberInput('abc'), { kind: 'ignore' });
  assert.deepEqual(parseNumberInput('  '), { kind: 'ignore' });
  assert.deepEqual(parseNumberInput('5', CONFIG_RANGES.fov), {
    kind: 'pending',
  });
  assert.deepEqual(parseNumberInput('45', CONFIG_RANGES.fov), {
    kind: 'live',
    value: 45,
  });
});

void test('reducers clamp to S5 ranges and ignore non-finite values', async () => {
  const { mod } = await loadSlice();
  let s = mod.default(undefined, { type: 'init' });
  s = mod.default(s, mod.updateCameraFov(500));
  assert.equal(at(s, 'camera.fov'), 120);
  s = mod.default(s, mod.updateCameraFov(1));
  assert.equal(at(s, 'camera.fov'), 20);
  s = mod.default(s, mod.updateCameraFov(Number.NaN));
  assert.equal(at(s, 'camera.fov'), 20);
  s = mod.default(s, mod.updateAmbientLight({ intensity: 10 }));
  assert.equal(at(s, 'lighting.ambient.intensity'), 3);
  s = mod.default(s, mod.updateDirectionalLight({ intensity: -2 }));
  assert.equal(at(s, 'lighting.directional.intensity'), 0);
  s = mod.default(s, mod.updateAnimation({ totalFrames: 1000, fps: 0 }));
  assert.equal(at(s, 'animation.totalFrames'), 360);
  assert.equal(at(s, 'animation.fps'), 1);
  s = mod.default(s, mod.updateOutput({ width: 5000, height: 3, quality: 99 }));
  assert.equal(at(s, 'output.width'), 1024);
  assert.equal(at(s, 'output.height'), 16);
  assert.equal(at(s, 'output.quality'), 30);
});

void test('stored out-of-range numbers are clamped on load without rewriting storage', async () => {
  const saved = clone(defaultConfig) as unknown as Obj;
  put(saved, 'camera.fov', 179);
  put(saved, 'output.quality', 80);
  put(saved, 'output.width', 2048);
  put(saved, 'animation.fps', 60);
  put(saved, 'animation.totalFrames', 1);
  put(saved, 'lighting.ambient.intensity', 9);
  const raw = JSON.stringify(saved);
  const { mod, store } = await loadSlice(raw);
  const s = mod.default(undefined, { type: 'init' });
  assert.equal(at(s, 'camera.fov'), 120);
  assert.equal(at(s, 'output.quality'), 30);
  assert.equal(at(s, 'output.width'), 1024);
  assert.equal(at(s, 'animation.totalFrames'), 2);
  assert.equal(at(s, 'animation.fps'), 50);
  assert.equal(at(s, 'lighting.ambient.intensity'), 3);
  assert.equal(store.get('appConfig'), raw);
});

void test('load deep-merges stored values over defaults and keeps legacy keys', async () => {
  const raw = JSON.stringify({
    camera: { fov: 50 },
    legacy: { old: [1, 2] },
    output: { width: 640, obsolete: 'x' },
  });
  const { mod, store } = await loadSlice(raw);
  const s = mod.default(undefined, { type: 'init' }) as unknown as Obj;
  assert.equal(at(s, 'camera.fov'), 50);
  assert.equal(at(s, 'camera.aspect'), defaultConfig.camera.aspect);
  assert.equal(at(s, 'output.width'), 640);
  assert.equal(at(s, 'output.height'), defaultConfig.output.height);
  assert.equal(at(s, 'output.obsolete'), 'x');
  assert.deepEqual(at(s, 'legacy'), { old: [1, 2] });
  assert.equal(at(s, 'animation.fps'), defaultConfig.animation.fps);
  assert.equal(store.get('appConfig'), raw);
});

void test('serialized infinities (null) fall back to defaults', async () => {
  const raw = JSON.stringify(defaultConfig);
  const { mod } = await loadSlice(raw);
  const s = mod.default(undefined, { type: 'init' });
  assert.equal(s.scene.orbitControls.minAzimuthAngle, -Infinity);
  assert.equal(s.scene.orbitControls.maxAzimuthAngle, Infinity);
});

void test('state carries current version and next save persists it', async () => {
  const { mod, store } = await loadSlice(
    JSON.stringify({ camera: { fov: 50 } }),
  );
  let s = mod.default(undefined, { type: 'init' });
  assert.equal(s.version, defaultConfig.version);
  assert.equal(typeof s.version, 'number');
  assert.equal(store.get('appConfig'), '{"camera":{"fov":50}}');
  s = mod.default(s, mod.updateCameraFov(60));
  const written = JSON.parse(store.get('appConfig')!) as Obj;
  assert.equal(written.version, defaultConfig.version);
  assert.equal(at(written, 'camera.fov'), 60);
});

void test('migrations run from the stored version up to the current one', async () => {
  const { mod } = await loadSlice();
  const calls: number[] = [];
  const out = mod.migrateConfig(
    { version: 1, a: 1 },
    {
      1: (c) => (calls.push(1), { ...c, b: 2 }),
      2: (c) => (calls.push(2), { ...c, c: 3 }),
    },
    3,
  );
  assert.deepEqual(calls, [1, 2]);
  assert.deepEqual(out, { version: 3, a: 1, b: 2, c: 3 });
  const untouched = mod.migrateConfig(
    { version: 3, a: 1 },
    { 1: () => ({}) },
    3,
  );
  assert.deepEqual(untouched, { version: 3, a: 1 });
});

void test('generation guard helper rejects out-of-range values with a message', () => {
  const base = clone(defaultConfig);
  assert.equal(findRangeError(base), null);
  const bad = clone(base);
  bad.animation.totalFrames = 361;
  assert.equal(
    findRangeError(bad),
    'Total Frames must be a whole number between 2 and 360.',
  );
  const bad2 = clone(base);
  bad2.output.width = 8;
  assert.equal(
    findRangeError(bad2),
    'Output width must be a whole number between 16 and 1024.',
  );
  const bad3 = clone(base);
  bad3.camera.fov = 130;
  assert.equal(findRangeError(bad3), 'Camera FOV must be between 20 and 120.');
});

void test('the output size limit defaults to 1024 and unlocks up to 2048', () => {
  for (const unset of [undefined, '', '  ', 'big', '1500.5']) {
    assert.equal(resolveMaxOutputSize(unset), 1024, String(unset));
  }
  assert.equal(resolveMaxOutputSize('2048'), 2048);
  assert.equal(resolveMaxOutputSize('1536'), 1536);
  assert.equal(resolveMaxOutputSize('8192'), 2048);
  // Never below the 512 default output.
  assert.equal(resolveMaxOutputSize('256'), 512);
});

void test('aspect range is 0.25-4 step 0.05 and non-integer', () => {
  assert.deepEqual(CONFIG_RANGES.aspect, {
    min: 0.25,
    max: 4,
    step: 0.05,
    integer: false,
  });
});

void test('resolveProjectionAspect uses output ratio unless overridden', () => {
  const base = { output: { width: 800, height: 400 } };
  assert.equal(
    resolveProjectionAspect({ ...base, camera: { aspect: null } }),
    2,
  );
  assert.equal(
    resolveProjectionAspect({ ...base, camera: { aspect: 1.5 } }),
    1.5,
  );
  assert.equal(resolveProjectionAspect(base), 2);
});

void test('findRangeError rejects an out-of-range aspect override only', () => {
  const ok = defaultConfig;
  assert.equal(
    findRangeError({ ...ok, camera: { ...ok.camera, aspect: null } }),
    null,
  );
  assert.equal(
    findRangeError({ ...ok, camera: { ...ok.camera, aspect: 2 } }),
    null,
  );
  assert.equal(
    findRangeError({ ...ok, camera: { ...ok.camera, aspect: 9 } }),
    'Camera aspect must be between 0.25 and 4.',
  );
});

void test('model ranges: default size 0.1-10 step 0.1, position -10..10 step 0.1', () => {
  assert.deepEqual(CONFIG_RANGES.modelSize, {
    min: 0.1,
    max: 10,
    step: 0.1,
    integer: false,
  });
  assert.deepEqual(CONFIG_RANGES.modelPosition, {
    min: -10,
    max: 10,
    step: 0.1,
    integer: false,
  });
});

void test('findRangeError reports model size and position', () => {
  const m = defaultConfig.model;
  const with_ = (model: object) => ({ ...defaultConfig, model });
  assert.equal(findRangeError(defaultConfig), null);
  assert.equal(
    findRangeError(with_({ ...m, defaultSize: 0 })),
    'Model size must be between 0.1 and 10.',
  );
  assert.equal(
    findRangeError(with_({ ...m, position: { x: 0, y: 11, z: 0 } })),
    'Model position Y must be between -10 and 10.',
  );
});

void test('model size and position clamp in reducers and on load', async () => {
  const { mod } = await loadSlice();
  let state = mod.default(undefined, { type: 'init' });
  state = mod.default(state, mod.updateModelSize(99));
  assert.equal(state.model.defaultSize, 10);
  state = mod.default(state, mod.updateModelSize(0));
  assert.equal(state.model.defaultSize, 0.1);
  state = mod.default(state, mod.updateModelPosition({ x: -50, z: 3 }));
  assert.deepEqual(state.model.position, { x: -10, y: 0, z: 3 });
  const loaded = await loadSlice(
    JSON.stringify({
      ...defaultConfig,
      model: { defaultSize: 500, position: { x: 99, y: -99, z: 1 } },
    }),
  );
  const s = loaded.mod.default(undefined, { type: 'init' });
  assert.equal(s.model.defaultSize, 10);
  assert.deepEqual(s.model.position, { x: 10, y: -10, z: 1 });
});
