import { beforeEach, expect, test, vi } from 'vitest';
import { urlMocks } from '~/components/testing/setup';
import { defaultConfig } from '~/config/customConfig';
import type { GenerationProgress } from './generationProgress';
import { renderModelJob } from './renderModelJob';
import type { CameraViewSnapshot, SceneManager } from './SceneManager';

const encoder = vi.hoisted(() => ({
  finish: vi.fn<(onProgress: (ratio: number) => void) => Promise<Blob>>(),
  dispose: vi.fn(),
  createPNG: vi.fn<(frame: string) => Promise<Blob>>(),
}));

vi.mock('./GIFGenerator', () => ({
  createGifEncoder: () => ({
    add: () => Promise.resolve(),
    finish: encoder.finish,
    dispose: encoder.dispose,
  }),
  createPNG: encoder.createPNG,
}));

beforeEach(() => {
  encoder.finish.mockReset().mockImplementation((onProgress) => {
    onProgress(1);
    return Promise.resolve(new Blob());
  });
  encoder.dispose.mockReset();
  encoder.createPNG.mockReset().mockResolvedValue(new Blob());
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const model = { name: 'fixture.obj', objPath: 'blob:obj', mtlPath: null };
const view = {} as CameraViewSnapshot;

function scene() {
  const calls: string[] = [];
  const fake = {
    loadModel: vi.fn(() => {
      calls.push('load');
      return Promise.resolve();
    }),
    applyView: vi.fn(() => {
      calls.push('view');
    }),
    captureFrames: vi.fn(() => {
      calls.push('capture');
      return Promise.resolve('first');
    }),
    dispose: vi.fn(),
  };
  return { calls, fake, manager: fake as unknown as SceneManager };
}

function run(
  manager: SceneManager,
  options: Parameters<typeof renderModelJob>[3] = {},
) {
  return renderModelJob(model, manager, defaultConfig, options);
}

void test('loads, applies the view, captures and saves, in that order', async () => {
  const { calls, fake, manager } = scene();
  const phases: GenerationProgress['phase'][] = [];

  const result = await run(manager, {
    view,
    onProgress: ({ phase }) => phases.push(phase),
  });

  expect(calls).toEqual(['load', 'view', 'capture']);
  expect(phases).toEqual(['loading', 'encoding', 'saving']);
  expect(encoder.createPNG).toHaveBeenCalledWith('first');
  expect(result).toEqual({
    model,
    gifUrl: 'blob:fake-1',
    pngUrl: 'blob:fake-2',
  });
  expect(encoder.dispose).toHaveBeenCalledTimes(1);
  // The caller owns the scene.
  expect(fake.dispose).not.toHaveBeenCalled();
});

void test('an already cancelled job does nothing', async () => {
  const { calls, manager } = scene();

  expect(await run(manager, { signal: AbortSignal.abort() })).toBeNull();
  expect(calls).toEqual([]);
});

void test('cancelling during the load skips the capture', async () => {
  const controller = new AbortController();
  const { fake, manager } = scene();
  fake.loadModel.mockImplementation(() => {
    controller.abort();
    return Promise.resolve();
  });

  expect(await run(manager, { signal: controller.signal })).toBeNull();
  expect(fake.captureFrames).not.toHaveBeenCalled();
  expect(urlMocks.create).not.toHaveBeenCalled();
});

void test('cancelling during the encode creates no URLs', async () => {
  const controller = new AbortController();
  encoder.createPNG.mockImplementation(() => {
    controller.abort();
    return Promise.resolve(new Blob());
  });

  expect(await run(scene().manager, { signal: controller.signal })).toBeNull();
  expect(urlMocks.create).not.toHaveBeenCalled();
});

void test.each(['load', 'capture', 'GIF', 'PNG'])(
  'a %s failure reaches the caller and creates no URLs',
  async (step) => {
    const { fake, manager } = scene();
    const failure = new Error(`${step} failed`);
    const failing = {
      load: fake.loadModel,
      capture: fake.captureFrames,
      GIF: encoder.finish,
      PNG: encoder.createPNG,
    }[step]!;
    failing.mockRejectedValue(failure);

    await expect(run(manager)).rejects.toBe(failure);
    expect(urlMocks.create).not.toHaveBeenCalled();
  },
);
