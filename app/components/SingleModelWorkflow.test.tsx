import { act, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { expect, test, vi } from 'vitest';
import store from '~/store/store';
import SingleModelWorkflow from './SingleModelWorkflow';
import { FakeScene, captureUntilAborted, deferred } from './testing/fakeScene';

vi.mock('~/utils/SceneManager', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  SceneManager: (await import('./testing/fakeScene')).FakeScene,
}));
vi.mock('~/utils/GIFGenerator', () => ({
  createGifEncoder: () => ({
    add: () => Promise.resolve(),
    finish: () => Promise.resolve(new Blob()),
    dispose: () => {},
  }),
  createPNG: () => Promise.resolve(new Blob()),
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

void test('Generate keeps the focus while generating and after finishing', async () => {
  const capture = deferred();
  FakeScene.capture = () => capture.promise.then(() => 'frame');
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
  generate.focus();
  await act(() => Promise.resolve(fireEvent.click(generate)));

  // A disabled button loses the focus in browsers; jsdom does not reproduce it.
  expect(generate.disabled).toBe(false);
  expect(generate.getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(generate);
  // Preview and job renderers; a repeated activation starts no other job.
  await act(() => Promise.resolve(fireEvent.click(generate)));
  expect(FakeScene.instances).toHaveLength(2);

  await act(() => Promise.resolve(capture.resolve()));

  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  expect(generate.getAttribute('aria-disabled')).toBeNull();
  expect(document.activeElement).toBe(generate);
});
