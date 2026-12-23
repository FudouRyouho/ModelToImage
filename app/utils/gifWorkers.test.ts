import assert from 'node:assert/strict';
import { test } from 'node:test';
import { releaseGifWorkers } from './gifWorkers';

const fakeWorker = (log: string[], name: string) => ({
  terminate: () => log.push(name),
});

void test('releaseGifWorkers aborts the encoder and terminates the idle workers', () => {
  const log: string[] = [];
  const encoder = {
    abort: () => log.push('abort'),
    freeWorkers: [fakeWorker(log, 'first'), fakeWorker(log, 'second')],
  };
  releaseGifWorkers(encoder);
  releaseGifWorkers(encoder);
  assert.deepEqual(log, ['abort', 'first', 'second', 'abort']);
  assert.equal(encoder.freeWorkers.length, 0);
});

void test('releaseGifWorkers tolerates an encoder that never spawned workers', () => {
  assert.doesNotThrow(() => releaseGifWorkers({ abort() {} }));
});
