import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addGifFrames } from './gifFrames';

void test('adds frames in input order when image loads finish out of order', async () => {
  const pending: ((value: string) => void)[] = [];
  const added: string[] = [];
  const encoder = { addFrame: (frame: string) => added.push(frame) };
  const result = addGifFrames(
    ['first', 'second', 'third'],
    () => new Promise<string>((resolve) => pending.push(resolve)),
    (frame) => encoder.addFrame(frame),
  );
  pending[2]!('third');
  pending[0]!('first');
  pending[1]!('second');
  await result;
  assert.deepEqual(added, ['first', 'second', 'third']);
});

void test('keeps already ordered frames in order', async () => {
  const added: string[] = [];
  await addGifFrames(
    ['first', 'second'],
    (frame) => Promise.resolve(frame),
    (frame) => {
      added.push(frame);
    },
  );
  assert.deepEqual(added, ['first', 'second']);
});

void test('rejects failed loads without adding any frames', async () => {
  const added: string[] = [];
  await assert.rejects(
    addGifFrames(
      ['first', 'second'],
      (frame) =>
        frame === 'second'
          ? Promise.reject(new Error('image error'))
          : Promise.resolve(frame),
      (frame) => added.push(frame),
    ),
    /image error/,
  );
  assert.deepEqual(added, []);
});

void test('rejects encoder errors and empty inputs', async () => {
  await assert.rejects(
    addGifFrames(
      ['first'],
      (frame) => Promise.resolve(frame),
      () => {
        throw new Error('encoder error');
      },
    ),
    /encoder error/,
  );
  await assert.rejects(
    addGifFrames(
      [],
      (frame) => Promise.resolve(frame),
      () => {},
    ),
    /No frames to encode/,
  );
});
