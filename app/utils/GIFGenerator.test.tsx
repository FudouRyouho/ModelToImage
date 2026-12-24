import { beforeEach, expect, test, vi } from 'vitest';
import { defaultConfig } from '~/config/customConfig';
import { IMGGenerator } from './GIFGenerator';

type Listener = (value?: unknown) => void;

const gif = vi.hoisted(() => ({
  instances: [] as InstanceType<typeof FakeGIF>[],
}));

/** Stands in for gif.js, which needs real workers and canvases. */
const { FakeGIF } = vi.hoisted(() => {
  const worker = () => ({
    terminate: vi.fn(),
    onerror: null as ((event: unknown) => void) | null,
  });
  class FakeGIF {
    listeners: Record<string, Listener> = {};
    frames: { width: number; height: number; delay: number }[] = [];
    activeWorkers: ReturnType<typeof worker>[] = [];
    freeWorkers: ReturnType<typeof worker>[] = [];
    workers = [worker(), worker()];
    options: { width: number; height: number };
    constructor(options: { width: number; height: number }) {
      this.options = options;
      gif.instances.push(this);
    }
    on(event: string, listener: Listener) {
      this.listeners[event] = listener;
    }
    addFrame(canvas: HTMLCanvasElement, { delay }: { delay: number }) {
      this.frames.push({
        width: canvas.width,
        height: canvas.height,
        delay,
      });
    }
    // Like gif.js: one worker busy, one idle.
    render() {
      this.activeWorkers = [this.workers[0]!];
      this.freeWorkers = [this.workers[1]!];
    }
    abort() {
      for (const busy of this.activeWorkers.splice(0)) busy.terminate();
    }
  }
  return { FakeGIF };
});

vi.mock('gif.js', () => ({ default: FakeGIF }));

beforeEach(() => {
  gif.instances.length = 0;
  vi.stubGlobal(
    'Image',
    class {
      onload?: () => void;
      onerror?: (error: unknown) => void;
      set src(value: string) {
        queueMicrotask(() =>
          value === 'broken' ? this.onerror?.('bad') : this.onload?.(),
        );
      }
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    fillRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
});

const config = {
  ...defaultConfig,
  animation: { ...defaultConfig.animation, fps: 20 },
  output: { ...defaultConfig.output, width: 320, height: 200 },
};

/** Starts an encode and waits until gif.js is rendering. */
async function render(frames = ['a', 'b', 'c'], signal?: AbortSignal) {
  const encoded = new IMGGenerator(config).createGIF(frames, signal);
  const encoder = gif.instances[0]!;
  await vi.waitFor(() => expect(encoder.activeWorkers).toHaveLength(1));
  return { encoded, encoder };
}

function expectWorkersTerminated(encoder: (typeof gif.instances)[number]) {
  for (const worker of encoder.workers) {
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  }
}

void test('encodes every frame at the output size and frame delay', async () => {
  const { encoded, encoder } = await render();
  const blob = new Blob();
  encoder.listeners.finished!(blob);

  expect(await encoded).toBe(blob);
  expect(encoder.options).toMatchObject({ width: 320, height: 200 });
  expect(encoder.frames).toEqual(
    Array(3).fill({ width: 320, height: 200, delay: 50 }),
  );
  expectWorkersTerminated(encoder);
});

void test('a failing worker rejects the encode and terminates the workers', async () => {
  const { encoded, encoder } = await render();
  const busy = encoder.workers[0]!;
  expect(busy.onerror).not.toBeNull();
  busy.onerror!(new Event('error'));

  await expect(encoded).rejects.toThrow('GIF encoding failed');
  expectWorkersTerminated(encoder);
});

void test('cancelling while encoding terminates the workers', async () => {
  const controller = new AbortController();
  const { encoded, encoder } = await render(['a'], controller.signal);
  controller.abort();

  await expect(encoded).rejects.toBe(controller.signal.reason);
  expectWorkersTerminated(encoder);
});

void test('a frame that cannot be decoded rejects before rendering', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const encoded = new IMGGenerator(config).createGIF(['a', 'broken']);

  await expect(encoded).rejects.toThrow('Unable to process ZIP');
  expect(gif.instances[0]!.frames).toEqual([]);
  expect(gif.instances[0]!.activeWorkers).toEqual([]);
});
