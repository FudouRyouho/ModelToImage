import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Color } from 'three';
import type * as ConfigSlice from '../store/configSlince';
import { defaultConfig } from '../config/customConfig';
import { hexStringToSerializableColor } from './colorSerialization';

let counter = 0;
const loadSlice = async (stored?: string) => {
  const store = new Map<string, string>();
  if (stored !== undefined) store.set('appConfig', stored);
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  };
  // Query string forces a fresh module (and initial state) per case.
  const specifier = `../store/configSlince.ts?case=${counter++}`;
  const mod = (await import(specifier)) as typeof ConfigSlice;
  return { mod, store };
};

const isPlain = (v: unknown): boolean => {
  if (v === null || typeof v !== 'object') return true;
  const proto: unknown = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return false;
  return Object.values(v).every(isPlain);
};

void test('color input payload keeps action and state serializable', async () => {
  const { mod } = await loadSlice();
  const payload = hexStringToSerializableColor('#445566');
  const action = mod.updateSceneBackground(payload);
  assert.ok(isPlain(action));
  const state = mod.default(undefined, action);
  assert.equal(state.scene.background, 0x445566);
  assert.ok(isPlain(state));
});

void test('reducers normalize Color instances to numbers in state', async () => {
  const { mod, store } = await loadSlice();
  let state = mod.default(undefined, { type: 'init' });
  state = mod.default(
    state,
    mod.updateAmbientLight({ color: new Color('#102030') }),
  );
  state = mod.default(
    state,
    mod.updateDirectionalLight({ color: new Color('#405060') }),
  );
  state = mod.default(state, mod.updateSceneBackground(new Color('#708090')));
  assert.equal(state.lighting.ambient.color, 0x102030);
  assert.equal(state.lighting.directional.color, 0x405060);
  assert.equal(state.scene.background, 0x708090);
  assert.ok(isPlain(state));
  assert.ok(isPlain(JSON.parse(store.get('appConfig')!)));
});

void test('legacy persisted Color {r,g,b} loads as hex and keeps other fields', async () => {
  const legacy = (hex: string): unknown =>
    JSON.parse(JSON.stringify(new Color(hex)));
  const saved = {
    ...defaultConfig,
    camera: { ...defaultConfig.camera, fov: 33 },
    scene: { ...defaultConfig.scene, background: legacy('#336699') },
    lighting: {
      ambient: { ...defaultConfig.lighting.ambient, color: legacy('#ff0000') },
      directional: {
        ...defaultConfig.lighting.directional,
        color: 0x123456,
      },
    },
    extra: { keep: true },
  };
  const raw = JSON.stringify(saved);
  const { mod, store } = await loadSlice(raw);
  const state = mod.default(undefined, { type: 'init' });
  assert.equal(state.scene.background, 0x336699);
  assert.equal(state.lighting.ambient.color, 0xff0000);
  assert.equal(state.lighting.directional.color, 0x123456);
  assert.equal(state.camera.fov, 33);
  assert.deepEqual((state as unknown as { extra: unknown }).extra, {
    keep: true,
  });
  assert.equal(store.get('appConfig'), raw, 'loading must not rewrite storage');
});

void test('valid stored numeric config loads unchanged', async () => {
  const saved = { ...defaultConfig, debug: 'normal' };
  const { mod } = await loadSlice(JSON.stringify(saved));
  const state = mod.default(undefined, { type: 'init' });
  assert.equal(state.scene.background, defaultConfig.scene.background);
  assert.equal(state.debug, 'normal');
});

void test('malformed persisted JSON falls back to defaults without deleting it', async () => {
  const { mod, store } = await loadSlice('{not json');
  const state = mod.default(undefined, { type: 'init' });
  assert.deepEqual(state, defaultConfig);
  assert.equal(store.get('appConfig'), '{not json');
});

void test('resetOption restores default numeric color', async () => {
  const { mod } = await loadSlice();
  let state = mod.default(undefined, mod.updateSceneBackground(0x010203));
  state = mod.default(state, mod.resetOption({ path: 'scene.background' }));
  assert.equal(state.scene.background, defaultConfig.scene.background);
});

void test('malformed persisted colors fall back per field and keep the rest', async () => {
  const saved = {
    ...defaultConfig,
    camera: { ...defaultConfig.camera, fov: 41 },
    scene: { ...defaultConfig.scene, background: 'notacolor' },
    lighting: {
      ambient: { ...defaultConfig.lighting.ambient, color: '#12345' },
      directional: { ...defaultConfig.lighting.directional, color: 0x123456 },
    },
  };
  const raw = JSON.stringify(saved);
  const { mod, store } = await loadSlice(raw);
  const state = mod.default(undefined, { type: 'init' });
  assert.equal(state.scene.background, defaultConfig.scene.background);
  assert.equal(
    state.lighting.ambient.color,
    defaultConfig.lighting.ambient.color,
  );
  assert.equal(state.lighting.directional.color, 0x123456);
  assert.equal(state.camera.fov, 41);
  assert.equal(store.get('appConfig'), raw);
});

void test('updateConfig never persists out-of-range numbers', async () => {
  const { mod, store } = await loadSlice();
  const state = mod.default(undefined, { type: 'init' });
  mod.default(
    state,
    mod.updateConfig({
      camera: { ...defaultConfig.camera, fov: 500 },
      output: { ...defaultConfig.output, width: 99999, quality: 80 },
    }),
  );
  const written = JSON.parse(store.get('appConfig')!) as typeof defaultConfig;
  assert.equal(written.camera.fov, 120);
  assert.equal(written.output.width, 2048);
  assert.equal(written.output.quality, 30);
  assert.equal(written.version, defaultConfig.version);
});

const legacyV1 = () => ({
  ...structuredClone(defaultConfig),
  version: 1,
  camera: {
    fov: 44,
    position: { x: 1, y: 2, z: 3 },
    aspect: 1000,
  },
  scene: {
    background: 0x445566,
    fog: { color: 0xcccccc, near: 50, far: 15, density: 0.3 },
    orbitControls: structuredClone(defaultConfig.scene.orbitControls),
    unknownScene: 'keep-me',
  },
  model: {
    scale: { x: 2, y: 3, z: 4 },
    position: { x: 7, y: 8, z: 9 },
    defaultSize: 3,
  },
  preview: { width: 1, height: 2, quality: 3, backgroundColor: 4 },
  output: { width: 640, height: 320, quality: 7, backgroundColor: 0 },
  extra: { keep: true },
});

void test('migration 1->2 drops removed keys, nulls aspect, keeps the rest', async () => {
  const raw = JSON.stringify(legacyV1());
  const { mod, store } = await loadSlice(raw);
  const state = mod.default(undefined, { type: 'init' }) as unknown as Record<
    string,
    Record<string, unknown>
  >;
  assert.equal(state.version, 2);
  assert.equal('fog' in state.scene!, false);
  assert.equal('preview' in state, false);
  assert.equal('scale' in state.model!, false);
  assert.equal('position' in state.camera!, false);
  assert.equal(state.camera!.aspect, null);
  assert.equal(state.camera!.fov, 44);
  assert.equal(state.scene!.background, 0x445566);
  assert.equal(state.scene!.unknownScene, 'keep-me');
  assert.deepEqual(state.model!.position, { x: 7, y: 8, z: 9 });
  assert.equal(state.model!.defaultSize, 3);
  assert.deepEqual(state.extra, { keep: true });
  assert.equal(state.output!.width, 640);
  assert.equal(store.get('appConfig'), raw, 'loading must not rewrite storage');
});

void test('migration 1->2 applies the same way through migrateConfig', async () => {
  const { mod } = await loadSlice();
  const out = mod.migrateConfig(legacyV1()) as Record<string, unknown>;
  assert.equal(out.version, 2);
  assert.equal('preview' in out, false);
  assert.deepEqual(Object.keys(mod.CONFIG_MIGRATIONS).map(Number), [0, 1]);
});

void test('the next save after a v1 load writes version 2 without removed keys', async () => {
  const { mod, store } = await loadSlice(JSON.stringify(legacyV1()));
  const state = mod.default(undefined, { type: 'init' });
  mod.default(state, mod.updateCameraFov(50));
  const written = JSON.parse(store.get('appConfig')!) as {
    version: number;
    camera: { fov: number; aspect: unknown };
    scene: object;
    model: object;
    extra: unknown;
  };
  assert.equal(written.version, 2);
  assert.equal(written.camera.fov, 50);
  assert.equal(written.camera.aspect, null);
  assert.equal('preview' in written, false);
  assert.equal('fog' in written.scene, false);
  assert.equal('scale' in written.model, false);
  assert.equal('position' in written.camera, false);
  assert.deepEqual(written.extra, { keep: true });
});

void test('camera aspect defaults to null, accepts a clamped number and resets to auto', async () => {
  const { mod } = await loadSlice();
  let state = mod.default(undefined, { type: 'init' });
  assert.equal(state.camera.aspect, null);
  state = mod.default(state, mod.updateCameraAspect(1.5));
  assert.equal(state.camera.aspect, 1.5);
  state = mod.default(state, mod.updateCameraAspect(100));
  assert.equal(state.camera.aspect, 4);
  state = mod.default(state, mod.resetOption({ path: 'camera.aspect' }));
  assert.equal(state.camera.aspect, null);
  state = mod.default(state, mod.updateCameraAspect(2));
  state = mod.default(state, mod.updateCameraAspect(null));
  assert.equal(state.camera.aspect, null);
});

void test('a stored v2 aspect override survives load and clamps when out of range', async () => {
  const keep = await loadSlice(
    JSON.stringify({ ...defaultConfig, camera: { fov: 75, aspect: 1.25 } }),
  );
  assert.equal(
    keep.mod.default(undefined, { type: 'init' }).camera.aspect,
    1.25,
  );
  const wild = await loadSlice(
    JSON.stringify({ ...defaultConfig, camera: { fov: 75, aspect: 1000 } }),
  );
  assert.equal(wild.mod.default(undefined, { type: 'init' }).camera.aspect, 4);
});

void test('transparentBackground defaults to false and old stored configs gain it without a rewrite', async () => {
  assert.equal(defaultConfig.output.transparentBackground, false);
  const legacyOutput: Record<string, unknown> = { ...defaultConfig.output };
  delete legacyOutput.transparentBackground;
  const raw = JSON.stringify({ ...defaultConfig, output: legacyOutput });
  const { mod, store } = await loadSlice(raw);
  const state = mod.default(undefined, { type: 'init' });
  assert.equal(state.output.transparentBackground, false);
  assert.equal(state.output.width, defaultConfig.output.width);
  assert.equal(store.get('appConfig'), raw);
});

void test('a stored boolean survives load and non-boolean values fall back to false', async () => {
  const stored = (value: unknown) =>
    JSON.stringify({
      ...defaultConfig,
      output: { ...defaultConfig.output, transparentBackground: value },
    });
  const load = async (value: unknown) =>
    (await loadSlice(stored(value))).mod.default(undefined, { type: 'init' });
  assert.equal((await load(true)).output.transparentBackground, true);
  for (const bad of ['true', 1, null, {}])
    assert.equal((await load(bad)).output.transparentBackground, false);
});

void test('updateOutput toggles transparentBackground, persists it and ignores non-booleans', async () => {
  const { mod, store } = await loadSlice();
  let state = mod.default(undefined, { type: 'init' });
  state = mod.default(state, mod.updateOutput({ transparentBackground: true }));
  assert.equal(state.output.transparentBackground, true);
  assert.equal(
    (JSON.parse(store.get('appConfig')!) as typeof defaultConfig).output
      .transparentBackground,
    true,
  );
  const bad = { transparentBackground: 'no' } as unknown as Parameters<
    typeof mod.updateOutput
  >[0];
  state = mod.default(state, mod.updateOutput(bad));
  assert.equal(state.output.transparentBackground, true);
  assert.equal(state.output.width, defaultConfig.output.width);
  assert.equal(
    mod.selectOutput({ config: state } as never).transparentBackground,
    true,
  );
});

void test('resetOption restores transparentBackground to false', async () => {
  const { mod } = await loadSlice();
  let state = mod.default(undefined, { type: 'init' });
  state = mod.default(state, mod.updateOutput({ transparentBackground: true }));
  state = mod.default(
    state,
    mod.resetOption({ path: 'output.transparentBackground' }),
  );
  assert.equal(state.output.transparentBackground, false);
});

void test('autoRotate (preview turntable) defaults to false but a stored value is kept without a rewrite', async () => {
  assert.equal(defaultConfig.animation.autoRotate, false);
  for (const stored of [true, false]) {
    const raw = JSON.stringify({
      ...defaultConfig,
      animation: { ...defaultConfig.animation, autoRotate: stored },
    });
    const { mod, store } = await loadSlice(raw);
    const state = mod.default(undefined, { type: 'init' });
    assert.equal(state.animation.autoRotate, stored);
    assert.equal(store.get('appConfig'), raw);
  }
  const { mod } = await loadSlice();
  const state = mod.default(undefined, { type: 'init' });
  assert.equal(state.animation.autoRotate, false);
  const on = mod.default(state, mod.updateAnimation({ autoRotate: true }));
  assert.equal(on.animation.autoRotate, true);
  assert.equal(
    mod.default(on, mod.resetOption({ path: 'animation.autoRotate' })).animation
      .autoRotate,
    false,
  );
});
