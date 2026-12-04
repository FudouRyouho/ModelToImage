import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Color } from 'three';
import {
  colorToSerializable,
  hexStringToSerializableColor,
  normalizeSerializableColor,
} from './colorSerialization';

void test('hex input string becomes the same sRGB hex number without loss', () => {
  assert.equal(hexStringToSerializableColor('#112233'), 0x112233);
  assert.equal(hexStringToSerializableColor('#ffffff'), 0xffffff);
  assert.equal(hexStringToSerializableColor('#000000'), 0);
  assert.equal(new Color(0x112233).getHexString(), '112233');
});

void test('every 8-bit channel round-trips through number and input string', () => {
  for (let v = 0; v < 256; v++) {
    const hex = `#${v.toString(16).padStart(2, '0').repeat(3)}`;
    const n = hexStringToSerializableColor(hex);
    assert.equal(`#${new Color(n).getHexString()}`, hex);
  }
});

void test('THREE.Color instance is converted to a plain number', () => {
  assert.equal(colorToSerializable(new Color('#336699')), 0x336699);
});

void test('legacy JSON Color {r,g,b} (linear) maps to its sRGB hex', () => {
  const legacy = JSON.parse(JSON.stringify(new Color('#336699'))) as unknown;
  assert.equal(normalizeSerializableColor(legacy, 0), 0x336699);
});

void test('numbers and css strings are preserved or converted', () => {
  assert.equal(normalizeSerializableColor(0xabcdef, 0), 0xabcdef);
  assert.equal(normalizeSerializableColor('#abcdef', 0), 0xabcdef);
});

void test('malformed values fall back', () => {
  assert.equal(normalizeSerializableColor(null, 7), 7);
  assert.equal(normalizeSerializableColor({ r: 'x' }, 7), 7);
  assert.equal(normalizeSerializableColor({ r: 2, g: 0, b: 0 }, 7), 7);
  assert.equal(normalizeSerializableColor(Number.NaN, 7), 7);
});

void test('invalid color strings fall back instead of becoming white', () => {
  for (const bad of ['notacolor', '', '#12345', '#aabbccdd', ' red ']) {
    assert.equal(normalizeSerializableColor(bad, 7), 7, JSON.stringify(bad));
  }
});

void test('valid THREE.Color string formats are preserved', () => {
  assert.equal(normalizeSerializableColor('#000000', 7), 0);
  assert.equal(normalizeSerializableColor('#ffffff', 7), 0xffffff);
  assert.equal(normalizeSerializableColor('#abc', 7), 0xaabbcc);
  assert.equal(normalizeSerializableColor('red', 7), 0xff0000);
  assert.equal(normalizeSerializableColor('rgb(10,20,30)', 7), 0x0a141e);
  assert.equal(normalizeSerializableColor('hsl(120,100%,50%)', 7), 0x00ff00);
});

void test('parsing never mutates console.warn and emits no warnings', () => {
  const original = console.warn;
  let assignments = 0;
  const calls: unknown[][] = [];
  const spy = (...args: unknown[]) => void calls.push(args);
  Object.defineProperty(console, 'warn', {
    configurable: true,
    get: () => spy,
    set: () => {
      assignments++;
    },
  });
  try {
    const inputs = [
      'notacolor',
      '',
      '#12345',
      '#aabbccdd',
      'rgb(1,2)',
      'rgba(0,0,0,0.5)',
      'foo(1,2,3)',
      '#abc',
      'red',
    ];
    for (const input of inputs) normalizeSerializableColor(input, 7);
    console.warn('unrelated');
    assert.equal(assignments, 0);
    assert.deepEqual(calls, [['unrelated']]);
  } finally {
    Object.defineProperty(console, 'warn', {
      configurable: true,
      writable: true,
      value: original,
    });
  }
  assert.equal(console.warn, original);
});

void test('color string boundaries', () => {
  const n = (s: string) => normalizeSerializableColor(s, 7);
  assert.equal(n('RED'), 0xff0000);
  assert.equal(n('#ABCDEF'), 0xabcdef);
  assert.equal(n('rgb(255,255,255)'), 0xffffff);
  assert.equal(n('rgb(300,0,0)'), 0xff0000);
  assert.equal(n('rgb(100%,0%,0%)'), 0xff0000);
  assert.equal(n('rgba(10,20,30,0.5)'), 0x0a141e);
  assert.equal(n('hsla(120,100%,50%,1)'), 0x00ff00);
  assert.equal(n('constructor'), 7);
  assert.equal(n('#abcd'), 7);
  assert.equal(n('#abg'), 7);
  assert.equal(n('rgb(1,2,3)x'), 7);
  assert.equal(n('rgb(1,2,3,4,5)'), 7);
});
