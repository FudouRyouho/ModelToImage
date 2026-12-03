import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeOutputGate } from './outputGate';

const near = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

// Projected half-height (tan) of the gate edge, relative to the camera.
const gateScale = (
  w: number,
  h: number,
  fov: number,
  aspect: number,
): { gateHalfH: number; gateHalfW: number } => {
  const g = computeOutputGate(w, h, fov, aspect);
  const viewHalfH = Math.tan((g.previewFov * Math.PI) / 360);
  return {
    gateHalfH: viewHalfH * g.gate.height,
    gateHalfW: viewHalfH * (w / h) * g.gate.width,
  };
};

void test('equal aspects: gate fills the viewport with the configured FOV', () => {
  const g = computeOutputGate(800, 800, 75, 1);
  assert.deepEqual(g.gate, { x: 0, y: 0, width: 1, height: 1 });
  near(g.previewFov, 75);
});

void test('narrow gate in a wide viewport is centered, full height, same FOV', () => {
  const g = computeOutputGate(1000, 500, 60, 1);
  near(g.previewFov, 60);
  near(g.gate.width, 0.5);
  near(g.gate.x, 0.25);
  near(g.gate.height, 1);
  near(g.gate.y, 0);
});

void test('wide gate in a portrait viewport widens the FOV and is shorter', () => {
  const g = computeOutputGate(400, 800, 60, 2);
  assert.ok(g.previewFov > 60);
  near(g.gate.width, 1);
  assert.ok(g.gate.height < 1);
  near(g.gate.y, (1 - g.gate.height) / 2);
  const { gateHalfH, gateHalfW } = gateScale(400, 800, 60, 2);
  near(gateHalfH, Math.tan((60 * Math.PI) / 360));
  near(gateHalfW / gateHalfH, 2);
});

const pixelAspect = (
  g: ReturnType<typeof computeOutputGate>,
  w: number,
  h: number,
) => (g.gate.width * w) / (g.gate.height * h);

void test('gate always has the exact requested aspect and fits the viewport', () => {
  for (const [w, h, a] of [
    [1440, 900, 0.5],
    [1440, 900, 4],
    [400, 800, 1],
    [783, 694, 2048 / 16],
    [2048, 16, 2048 / 16],
    [16, 2048, 16 / 2048],
    [2048, 16, 0.25],
    [16, 2048, 4],
  ] as const) {
    for (const fov of [20, 100, 120]) {
      const g = computeOutputGate(w, h, fov, a);
      assert.ok(g.gate.width <= 1 + 1e-9 && g.gate.height <= 1 + 1e-9);
      assert.ok(g.gate.x >= -1e-9 && g.gate.y >= -1e-9);
      assert.ok(g.gate.x + g.gate.width <= 1 + 1e-9);
      assert.ok(g.gate.y + g.gate.height <= 1 + 1e-9);
      assert.ok(g.previewFov >= fov - 1e-9 && g.previewFov <= 179);
      near(pixelAspect(g, w, h), a, 1e-6);
      near(g.gate.x, (1 - g.gate.width) / 2);
      near(g.gate.y, (1 - g.gate.height) / 2);
    }
  }
});

void test('exact is true when the preview can contain the gate', () => {
  for (const [w, h, fov, a] of [
    [800, 800, 75, 1],
    [1000, 500, 60, 1],
    [400, 800, 60, 2],
    [1440, 900, 20, 4],
    [1440, 900, 120, 0.5],
  ] as const) {
    assert.equal(computeOutputGate(w, h, fov, a).exact, true);
  }
});

void test('exact is false when the 179 degree clamp is needed, keeping the exact aspect', () => {
  for (const [w, h, fov, a] of [
    [783, 694, 120, 2048 / 16],
    [783, 694, 100, 2048 / 16],
    [16, 2048, 120, 4],
  ] as const) {
    const g = computeOutputGate(w, h, fov, a);
    assert.equal(g.exact, false, `${w}x${h} fov ${fov}`);
    near(g.previewFov, 179);
    near(pixelAspect(g, w, h), a, 1e-6);
  }
});

void test('wide gate in a portrait viewport at FOV 20 stays exact', () => {
  const g = computeOutputGate(16, 2048, 20, 2048 / 16);
  near(pixelAspect(g, 16, 2048), 128, 1e-6);
});
