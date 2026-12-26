import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { assembleGif, frameTask, type EncodedFrame } from './gifWorkerProtocol';

const require = createRequire(import.meta.url);

/** Runs the real gif.js worker script, so an upgrade that changes it fails here. */
function gifWorker() {
  const replies: EncodedFrame[] = [];
  const self = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: (frame: EncodedFrame) => replies.push(frame),
  };
  runInNewContext(
    readFileSync(require.resolve('gif.js/dist/gif.worker.js'), 'utf8'),
    { self, Uint8Array, Int32Array, navigator: { userAgent: 'node' } },
  );
  return (task: unknown) => {
    self.onmessage!({ data: task });
    return replies.pop()!;
  };
}

void test('the gif.js worker encodes one frame per message into one GIF', () => {
  const encode = gifWorker();
  const parts = [0, 1].map((index) =>
    encode(
      frameTask(new Uint8ClampedArray(2 * 2 * 4).fill(index * 200), {
        index,
        total: 2,
        width: 2,
        height: 2,
        fps: 20,
        quality: 10,
      }),
    ),
  );
  const gif = Buffer.concat(assembleGif(parts));

  assert.equal(gif.subarray(0, 6).toString('latin1'), 'GIF89a');
  assert.equal(gif.indexOf('GIF89a', 6), -1);
  assert.deepEqual([gif.readUInt16LE(6), gif.readUInt16LE(8)], [2, 2]);
  assert.equal(gif.at(-1), 0x3b);
  // One graphic control block per frame, each with the 50 ms delay.
  const control = Buffer.from([0x21, 0xf9, 0x04]);
  const first = gif.indexOf(control);
  const second = gif.indexOf(control, first + 1);
  assert.ok(first > 0 && second > first);
  assert.equal(gif.readUInt16LE(second + 4), 5);
});
