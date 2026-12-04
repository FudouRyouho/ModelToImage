import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  DAMPING_FACTOR,
  PAN_STEP,
  VIEWER_SHORTCUTS,
  clampToSphere,
  initialPose,
  keyToViewerAction,
  MODEL_CORE_FRACTION,
  targetBound,
  wheelZoomToCursor,
} from './viewerControls';

const key = (
  name: string,
  mods: Partial<Record<'alt' | 'ctrl' | 'meta' | 'shift', boolean>> = {},
) => ({
  key: name,
  shiftKey: !!mods.shift,
  ctrlKey: !!mods.ctrl,
  altKey: !!mods.alt,
  metaKey: !!mods.meta,
});

const view = (distance: number, fovDeg = 60, aspect = 1) => ({
  distance,
  fovDeg,
  aspect,
});

void test('targetBound keeps the model center in view when zoomed out', () => {
  const t = Math.tan(Math.PI / 6);
  const half = (2 * t) / (1 + t);
  const bound = targetBound({
    center: { x: 0, y: 0, z: 0 },
    radius: 0.5,
    ...view(2),
  });
  assert.ok(Math.abs(bound - half) < 1e-12);
});

void test('targetBound shrinks to the model core when zoomed in, never to zero', () => {
  const at = (distance: number, aspect = 1) =>
    targetBound({
      center: { x: 0, y: 0, z: 0 },
      radius: 1,
      ...view(distance, 60, aspect),
    });
  assert.ok(at(0.5) <= at(2) && at(2) < at(8));
  assert.equal(at(0.001), MODEL_CORE_FRACTION, 'zoomed in: the model core');
  assert.equal(at(0.001, 0.2), MODEL_CORE_FRACTION);
  {
    const t = 0.5 * Math.tan(Math.PI / 6);
    assert.ok(Math.abs(at(8, 0.5) - (8 * t) / (1 + t)) < 1e-12);
  }
  assert.equal(at(8, 3), at(8, 1), 'wide aspects use the vertical extent');
});

void test('targetBound never excludes the fitted origin target of an offset model', () => {
  const center = { x: 3, y: 4, z: 0 };
  assert.equal(targetBound({ center, radius: 0.5, ...view(1) }), 5);
  assert.equal(targetBound({ center, radius: 9, ...view(0.1) }), 5);
  assert.ok(targetBound({ center, radius: 0.5, ...view(100) }) > 5);
});

void test('clampToSphere keeps inside points and projects outside ones', () => {
  const inside = { x: 1, y: -2, z: 0.5 };
  assert.deepEqual(clampToSphere(inside, 5), inside);
  assert.deepEqual(clampToSphere({ x: 0, y: 0, z: 0 }, 1), {
    x: 0,
    y: 0,
    z: 0,
  });
  const outside = clampToSphere({ x: 30, y: 0, z: 40 }, 5);
  assert.ok(Math.abs(outside.x - 3) < 1e-12);
  assert.equal(outside.y, 0);
  assert.ok(Math.abs(outside.z - 4) < 1e-12);
  const far = clampToSphere({ x: -1e9, y: 1e9, z: 1e9 }, 2);
  assert.ok(Math.abs(Math.hypot(far.x, far.y, far.z) - 2) < 1e-9);
  assert.ok(far.x < 0 && far.y > 0 && far.z > 0);
});

void test('clampToSphere accepts a center', () => {
  const center = { x: 10, y: 0, z: 0 };
  assert.deepEqual(clampToSphere({ x: 11, y: 0, z: 0 }, 2, center), {
    x: 11,
    y: 0,
    z: 0,
  });
  const clamped = clampToSphere({ x: 10, y: 50, z: 0 }, 2, center);
  assert.ok(
    Math.abs(clamped.x - 10) < 1e-12 && Math.abs(clamped.y - 2) < 1e-12,
  );
  assert.deepEqual(clampToSphere({ x: 5, y: 0, z: 0 }, 5), {
    x: 5,
    y: 0,
    z: 0,
  });
});

void test('clampToSphere does not mutate its input', () => {
  const input = { x: 10, y: 0, z: 0 };
  clampToSphere(input, 1);
  assert.deepEqual(input, { x: 10, y: 0, z: 0 });
});

void test('initialPose looks at the origin from +z at the fitted distance', () => {
  assert.deepEqual(initialPose(7.5), {
    position: { x: 0, y: 0, z: 7.5 },
    target: { x: 0, y: 0, z: 0 },
  });
});

void test('arrows orbit, Shift+arrows pan', () => {
  assert.deepEqual(keyToViewerAction(key('ArrowLeft')), {
    type: 'orbit',
    horizontal: -0.1,
    vertical: 0,
  });
  assert.deepEqual(keyToViewerAction(key('ArrowDown')), {
    type: 'orbit',
    horizontal: 0,
    vertical: 0.1,
  });
  assert.deepEqual(keyToViewerAction(key('ArrowRight', { shift: true })), {
    type: 'pan',
    x: PAN_STEP,
    y: 0,
  });
  assert.deepEqual(keyToViewerAction(key('ArrowUp', { shift: true })), {
    type: 'pan',
    x: 0,
    y: PAN_STEP,
  });
  assert.deepEqual(keyToViewerAction(key('ArrowLeft', { shift: true })), {
    type: 'pan',
    x: -PAN_STEP,
    y: 0,
  });
  assert.deepEqual(keyToViewerAction(key('ArrowDown', { shift: true })), {
    type: 'pan',
    x: 0,
    y: -PAN_STEP,
  });
});

void test('+, = and - zoom (Shift is how + is typed), F and 0 reset', () => {
  assert.deepEqual(keyToViewerAction(key('+')), { type: 'zoom', factor: 0.8 });
  assert.deepEqual(keyToViewerAction(key('+', { shift: true })), {
    type: 'zoom',
    factor: 0.8,
  });
  assert.deepEqual(keyToViewerAction(key('=')), { type: 'zoom', factor: 0.8 });
  assert.deepEqual(keyToViewerAction(key('-')), { type: 'zoom', factor: 1.25 });
  for (const name of ['f', 'F', '0'])
    assert.deepEqual(keyToViewerAction(key(name)), { type: 'reset' });
});

void test('Tab, Escape, other keys and Ctrl/Alt/Meta combos are not handled', () => {
  for (const name of ['Tab', 'Escape', 'a', 'Enter', ' ', 'Home', ')'])
    assert.equal(keyToViewerAction(key(name)), null, name);
  assert.equal(keyToViewerAction(key('Tab', { shift: true })), null);
  for (const mod of ['ctrl', 'alt', 'meta'] as const)
    for (const name of ['ArrowLeft', '+', '=', '-', 'f', '0'])
      assert.equal(
        keyToViewerAction(key(name, { [mod]: true })),
        null,
        `${mod}+${name}`,
      );
  assert.equal(
    keyToViewerAction(key('ArrowLeft', { shift: true, ctrl: true })),
    null,
  );
});

void test('fixed viewer constants and documented shortcuts', () => {
  assert.equal(DAMPING_FACTOR, 0.12);
  assert.equal(
    VIEWER_SHORTCUTS,
    'Drag: orbit · Right-drag or Shift+drag: pan · Wheel: zoom · Arrows: orbit · Shift+Arrows: pan · +/−: zoom · F or 0: reset view · Double-click: reset',
  );
});

void test('wheelZoomToCursor arms cursor zoom for wheel events only', () => {
  const element = new EventTarget();
  const controls = { zoomToCursor: false } as unknown as OrbitControls;
  const wheel = wheelZoomToCursor(element);
  wheel.attach(controls);
  for (const type of ['pointerdown', 'pointermove', 'touchmove', 'keydown'])
    element.dispatchEvent(new Event(type));
  assert.equal(controls.zoomToCursor, false);
  element.dispatchEvent(new Event('wheel'));
  assert.equal(controls.zoomToCursor, true);
  controls.zoomToCursor = false;
  wheel.dispose();
  element.dispatchEvent(new Event('wheel'));
  assert.equal(controls.zoomToCursor, false, 'disposed listener is gone');
});

void test('wheelZoomToCursor runs before listeners registered later', () => {
  const element = new EventTarget();
  const controls = { zoomToCursor: false } as unknown as OrbitControls;
  const wheel = wheelZoomToCursor(element);
  wheel.attach(controls);
  let seen: boolean | null = null;
  element.addEventListener('wheel', () => {
    seen = controls.zoomToCursor;
  });
  element.dispatchEvent(new Event('wheel'));
  assert.equal(seen, true);
});
