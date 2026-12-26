import { beforeEach, expect, test, vi } from 'vitest';
import { defaultConfig } from '~/config/customConfig';
import { createGifEncoder } from './GIFGenerator';

interface Task {
  index: number;
  last: boolean;
  delay: number;
  quality: number;
  width: number;
  height: number;
}

/** Stands in for the gif.js worker: tests decide when and how it answers. */
class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onmessageerror: ((event: unknown) => void) | null = null;
  tasks: Task[] = [];
  terminate = vi.fn();
  constructor() {
    FakeWorker.instances.push(this);
  }
  postMessage(task: Task) {
    this.tasks.push(task);
  }
  answer() {
    const { index } = this.tasks.at(-1)!;
    this.onmessage!({
      data: {
        index,
        data: [Uint8Array.of(index + 1, 99)],
        cursor: 1,
        pageSize: 2,
      },
    });
  }
}

beforeEach(() => {
  FakeWorker.instances = [];
  vi.stubGlobal('Worker', FakeWorker);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(),
    drawImage: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  } as unknown as CanvasRenderingContext2D);
});

const config = {
  ...defaultConfig,
  animation: { ...defaultConfig.animation, totalFrames: 3, fps: 20 },
  output: { ...defaultConfig.output, width: 320, height: 200, quality: 7 },
};

const frame = () => document.createElement('canvas');

// jsdom's Blob has no arrayBuffer().
const bytesOf = (blob: Blob) =>
  new Promise<number[]>((resolve) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve([...new Uint8Array(reader.result as ArrayBuffer)]);
    reader.readAsArrayBuffer(blob);
  });

function start(signal?: AbortSignal) {
  const encoder = createGifEncoder(config, signal);
  const [first, second] = FakeWorker.instances;
  return { encoder, first: first!, second: second! };
}

function expectWorkersTerminated() {
  for (const worker of FakeWorker.instances) {
    expect(worker.terminate).toHaveBeenCalled();
  }
}

void test('sends each frame with the output settings and joins them in order', async () => {
  const { encoder, first, second } = start();
  const ratios: number[] = [];
  await encoder.add(frame());
  await encoder.add(frame());
  second.answer();
  await encoder.add(frame());
  const finished = encoder.finish((ratio) => ratios.push(ratio));
  second.answer();
  first.answer();

  expect(await bytesOf(await finished)).toEqual([1, 2, 3]);
  expect((await finished).type).toBe('image/gif');
  expect(first.tasks[0]).toMatchObject({
    index: 0,
    last: false,
    delay: 50,
    quality: 7,
    width: 320,
    height: 200,
  });
  expect(second.tasks[1]).toMatchObject({ index: 2, last: true });
  expect(ratios.at(-1)).toBe(1);
});

void test('waits for a free worker instead of queueing frames', async () => {
  const { encoder, first, second } = start();
  await encoder.add(frame());
  await encoder.add(frame());
  let added = false;
  const third = encoder.add(frame()).then(() => {
    added = true;
  });
  await Promise.resolve();
  expect(added).toBe(false);
  expect(first.tasks.length + second.tasks.length).toBe(2);

  first.answer();
  await third;
  expect(first.tasks).toHaveLength(2);
});

void test('a failing worker rejects the pending frame and the finish', async () => {
  const { encoder, first } = start();
  await encoder.add(frame());
  await encoder.add(frame());
  const third = encoder.add(frame());
  first.onerror!(new Event('error'));

  await expect(third).rejects.toThrow('GIF encoding failed');
  await expect(encoder.finish()).rejects.toThrow('GIF encoding failed');
  encoder.dispose();
  expectWorkersTerminated();
});

void test('an unreadable reply rejects instead of hanging', async () => {
  const { encoder, first } = start();
  await encoder.add(frame());
  await encoder.add(frame());
  const third = encoder.add(frame());
  first.onmessageerror?.(new Event('messageerror'));

  await expect(third).rejects.toThrow('GIF encoding failed');
});

void test('cancelling rejects the pending frame and terminates the workers', async () => {
  const controller = new AbortController();
  const { encoder } = start(controller.signal);
  await encoder.add(frame());
  await encoder.add(frame());
  const third = encoder.add(frame());
  controller.abort();

  await expect(third).rejects.toBe(controller.signal.reason);
  expectWorkersTerminated();
});

void test('refuses to finish with frames missing', async () => {
  const { encoder, first } = start();
  await encoder.add(frame());
  first.answer();

  await expect(encoder.finish()).rejects.toThrow('Missing frames');
});
