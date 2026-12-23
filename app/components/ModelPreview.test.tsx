import { act, render } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { defaultConfig } from '~/config/customConfig';
import { createPreviewSession } from '~/utils/previewSession';
import { ModelPreview } from './ModelPreview';
import { FakeScene, deferred, fakePackage } from './testing/fakeScene';

vi.mock('~/utils/SceneManager', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SceneManager: (await import('./testing/fakeScene')).FakeScene,
}));

async function mountPreview() {
  const imported = fakePackage();
  const session = await createPreviewSession(new Blob(), () =>
    Promise.resolve(imported),
  );
  const onReady = vi.fn();
  const view = render(
    <ModelPreview session={session} config={defaultConfig} onReady={onReady} />,
  );
  await act(() => Promise.resolve());
  return { imported, session, onReady, ...view };
}

void test('a loaded preview is disposed once and releases the package on unmount', async () => {
  const { imported, session, onReady, unmount } = await mountPreview();
  expect(onReady).toHaveBeenCalledTimes(1);

  unmount();
  const [scene] = FakeScene.instances;
  expect(scene!.dispose).toHaveBeenCalledTimes(1);
  // The package belongs to the session, which is still open.
  expect(imported.dispose).not.toHaveBeenCalled();
  session.close();
  expect(imported.dispose).toHaveBeenCalledTimes(1);
});

void test('unmounting during the load drops the renderer now and the package after it', async () => {
  const load = deferred();
  FakeScene.load = () => load.promise;
  const { imported, session, onReady, unmount } = await mountPreview();

  unmount();
  session.close();
  const [scene] = FakeScene.instances;
  expect(scene!.discard).toHaveBeenCalledTimes(1);
  // The pending load still reads the package URLs.
  expect(imported.dispose).not.toHaveBeenCalled();

  await act(() => Promise.resolve(load.resolve()));
  expect(scene!.dispose).toHaveBeenCalledTimes(1);
  expect(imported.dispose).toHaveBeenCalledTimes(1);
  expect(onReady).not.toHaveBeenCalled();
});
