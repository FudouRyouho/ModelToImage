import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  IDLE_RESUME_MS,
  TurntableClock,
  frameAngle,
  liveFrameIndex,
} from './turntable';

void test('frameAngle is index * 2PI / totalFrames', () => {
  assert.equal(frameAngle(0, 90), 0);
  assert.equal(frameAngle(1, 4), Math.PI / 2);
  assert.equal(frameAngle(2, 4), Math.PI);
  assert.equal(frameAngle(45, 90), Math.PI);
  for (const total of [2, 7, 90, 360])
    for (let i = 0; i < total; i++)
      assert.equal(frameAngle(i, total), (i * Math.PI * 2) / total);
});

void test('liveFrameIndex is floor(elapsed * fps) % totalFrames', () => {
  assert.equal(liveFrameIndex(0, 30, 90), 0);
  assert.equal(liveFrameIndex(0.0333, 30, 90), 0);
  assert.equal(liveFrameIndex(1 / 30, 30, 90), 1);
  assert.equal(liveFrameIndex(1, 30, 90), 30);
  assert.equal(liveFrameIndex(3, 30, 90), 0);
  assert.equal(liveFrameIndex(3.5, 30, 90), 15);
  assert.equal(liveFrameIndex(2.5, 4, 4), 2);
  assert.equal(liveFrameIndex(1, 60, 2), 0);
  assert.equal(liveFrameIndex(-1, 30, 90), 0);
  assert.equal(liveFrameIndex(1, 30, 0), 0);
});

void test('a higher fps advances faster over the same time', () => {
  assert.ok(liveFrameIndex(0.5, 20, 360) > liveFrameIndex(0.5, 5, 360));
  assert.equal(liveFrameIndex(0.5, 20, 360), 10);
  assert.equal(liveFrameIndex(0.5, 5, 360), 2);
});

void test('clock advances while idle and freezes during interaction', () => {
  const clock = new TurntableClock(0);
  assert.equal(clock.tick(500, 4, 4), 2);
  clock.interact(500);
  assert.equal(clock.tick(1000, 4, 4), 2);
  assert.equal(clock.tick(500 + IDLE_RESUME_MS - 1, 4, 4), 2);
  // Resumes after the idle window; the paused time is not counted.
  assert.equal(clock.tick(500 + IDLE_RESUME_MS + 500, 4, 4), 0);
});

void test('a held pointer pauses until released plus the idle window', () => {
  const clock = new TurntableClock(0);
  clock.press();
  assert.equal(clock.tick(10000, 4, 4), 0);
  clock.release(10000);
  assert.equal(clock.tick(10000 + IDLE_RESUME_MS - 1, 4, 4), 0);
  assert.equal(clock.tick(10000 + IDLE_RESUME_MS + 250, 4, 4), 1);
});

void test('reset returns to frame 0 and does not count the time spent off', () => {
  const clock = new TurntableClock(0);
  assert.equal(clock.tick(750, 4, 4), 3);
  clock.reset(5000);
  assert.equal(clock.tick(5000, 4, 4), 0);
  assert.equal(clock.tick(5250, 4, 4), 1);
});
