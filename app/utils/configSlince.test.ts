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
    model: { ...defaultConfig.model, scale: { x: 2, y: 3, z: 4 } },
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
  assert.deepEqual(state.model.scale, { x: 2, y: 3, z: 4 });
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
