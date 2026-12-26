import { act, render } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { defaultConfig } from '~/config/customConfig';
import { createPreviewSession } from '~/utils/previewSession';
import { ModelProcessor } from './ModelProcessor';
import {
  FakeScene,
  captureUntilAborted,
  deferred,
  fakePackage,
} from './testing/fakeScene';
import { urlMocks } from './testing/setup';

const encoder = vi.hoisted(() => ({
  finish: vi.fn<(signal?: AbortSignal) => Promise<Blob>>(),
  dispose: vi.fn(),
}));

vi.mock('~/utils/SceneManager', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SceneManager: (await import('./testing/fakeScene')).FakeScene,
}));
vi.mock('~/utils/GIFGenerator', () => ({
  createGifEncoder: (_config: unknown, signal?: AbortSignal) => ({
    add: () => Promise.resolve(),
    finish: () => encoder.finish(signal),
    dispose: encoder.dispose,
  }),
  createPNG: () => Promise.resolve(new Blob()),
}));

beforeEach(() => {
  encoder.finish.mockReset().mockResolvedValue(new Blob());
  encoder.dispose.mockReset();
});

async function startJob() {
  const imported = fakePackage();
  const session = await createPreviewSession(new Blob(), () =>
    Promise.resolve(imported),
  );
  const onSettled = vi.fn();
  const view = render(
    <ModelProcessor
      session={session}
      config={defaultConfig}
      view={null}
      onProgress={() => {}}
      onSettled={onSettled}
    />,
  );
  await act(() => Promise.resolve());
  return { imported, session, onSettled, ...view };
}

/** Cancelling unmounts the processor; closing shows whether its lease is back. */
function expectNothingRetained(job: Awaited<ReturnType<typeof startJob>>) {
  const [scene] = FakeScene.instances;
  expect(scene!.dispose).toHaveBeenCalledTimes(1);
  expect(job.onSettled).not.toHaveBeenCalled();
  expect(urlMocks.create).not.toHaveBeenCalled();
  job.session.close();
  expect(job.imported.dispose).toHaveBeenCalledTimes(1);
}

void test('cancelling during capture releases the renderer and the package', async () => {
  FakeScene.capture = captureUntilAborted;
  const job = await startJob();

  await act(() => Promise.resolve(job.unmount()));

  expectNothingRetained(job);
  expect(encoder.finish).not.toHaveBeenCalled();
  expect(encoder.dispose).toHaveBeenCalledTimes(1);
});

void test('cancelling during the load releases everything once the load ends', async () => {
  const load = deferred();
  FakeScene.load = () => load.promise;
  const job = await startJob();

  job.unmount();
  await act(() => Promise.resolve(load.resolve()));

  expectNothingRetained(job);
});

void test('cancelling during encoding aborts the encoder and releases the renderer', async () => {
  encoder.finish.mockImplementation(async (signal) => {
    await captureUntilAborted(signal);
    return new Blob();
  });
  const job = await startJob();
  expect(encoder.finish).toHaveBeenCalledTimes(1);

  await act(() => Promise.resolve(job.unmount()));

  expectNothingRetained(job);
});

void test('a finished job disposes its renderer and revokes its URLs on unmount', async () => {
  const job = await startJob();
  expect(job.onSettled).toHaveBeenCalledWith(
    expect.objectContaining({ gifUrl: 'blob:fake-1', pngUrl: 'blob:fake-2' }),
    undefined,
  );
  expect(FakeScene.instances[0]!.dispose).toHaveBeenCalledTimes(1);

  job.unmount();

  expect(urlMocks.revoke).toHaveBeenCalledWith('blob:fake-1');
  expect(urlMocks.revoke).toHaveBeenCalledWith('blob:fake-2');
});
