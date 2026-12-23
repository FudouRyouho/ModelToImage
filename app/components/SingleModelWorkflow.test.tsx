import { act, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { expect, test, vi } from 'vitest';
import store from '~/store/store';
import SingleModelWorkflow from './SingleModelWorkflow';
import { FakeScene, captureUntilAborted } from './testing/fakeScene';

vi.mock('~/utils/SceneManager', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SceneManager: (await import('./testing/fakeScene')).FakeScene,
}));
vi.mock('~/utils/objZipImport', async (importOriginal) => {
  const { fakePackage } = await import('./testing/fakeScene');
  return {
    ...(await importOriginal<object>()),
    importObjZip: () => Promise.resolve(fakePackage()),
  };
});

void test('Cancel releases the job and returns the focus to Generate', async () => {
  FakeScene.capture = captureUntilAborted;
  const { container } = render(
    <Provider store={store}>
      <SingleModelWorkflow />
    </Provider>,
  );
  fireEvent.change(container.querySelector('input[type="file"]')!, {
    target: { files: [new File([], 'fixture.zip')] },
  });
  await act(() => Promise.resolve());
  const generate = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Generate PNG + GIF',
  });
  expect(generate.disabled).toBe(false);
  fireEvent.click(generate);
  await act(() => Promise.resolve());

  const cancel = screen.getByRole('button', { name: 'Cancel' });
  cancel.focus();
  await act(() => Promise.resolve(fireEvent.click(cancel)));

  expect(document.activeElement).toBe(generate);
  expect(generate.disabled).toBe(false);
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  // The preview keeps its renderer; the job's own one is disposed.
  const [preview, job] = FakeScene.instances;
  expect(preview!.dispose).not.toHaveBeenCalled();
  expect(job!.dispose).toHaveBeenCalledTimes(1);
  expect(store.getState().notifications.notifications).toMatchObject([
    { message: 'Generation cancelled' },
  ]);
});
