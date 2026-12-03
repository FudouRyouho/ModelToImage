import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Color } from 'three';
import { defaultConfig } from '../config/customConfig';
import { applyClearState, resolveClearState } from './sceneBackground';

const withOutput = (
  background: unknown,
  transparentBackground: unknown,
): Parameters<typeof resolveClearState>[0] =>
  ({
    scene: { ...defaultConfig.scene, background },
    output: { ...defaultConfig.output, transparentBackground },
  }) as Parameters<typeof resolveClearState>[0];

void test('default config resolves to the opaque #112233 clear state', () => {
  assert.deepEqual(resolveClearState(defaultConfig), {
    color: 0x112233,
    alpha: 1,
  });
});

void test('transparent output keeps the color but clears with alpha 0', () => {
  assert.deepEqual(resolveClearState(withOutput(0x445566, true)), {
    color: 0x445566,
    alpha: 0,
  });
});

void test('the configured color follows scene.background, not output.backgroundColor', () => {
  const config = {
    scene: { ...defaultConfig.scene, background: 0xabcdef },
    output: { ...defaultConfig.output, backgroundColor: 0x000000 },
  };
  assert.equal(resolveClearState(config).color, 0xabcdef);
});

void test('non-boolean transparent values and legacy colors stay opaque and valid', () => {
  assert.equal(resolveClearState(withOutput(0x112233, 'yes')).alpha, 1);
  assert.equal(resolveClearState(withOutput(0x112233, undefined)).alpha, 1);
  assert.equal(
    resolveClearState(withOutput(new Color('#336699'), false)).color,
    0x336699,
  );
  assert.equal(
    resolveClearState(withOutput('nonsense', false)).color,
    0x112233,
  );
});

void test('applyClearState hands the sRGB color and alpha to the renderer', () => {
  const calls: { hex: number; alpha: number }[] = [];
  applyClearState(
    {
      setClearColor: (color: Color, alpha: number) =>
        calls.push({ hex: color.getHex(), alpha }),
    },
    { color: 0x112233, alpha: 0 },
  );
  assert.deepEqual(calls, [{ hex: 0x112233, alpha: 0 }]);
});
