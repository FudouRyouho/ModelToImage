import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createPreviewSession,
  createPreviewSessionOwner,
  startPreviewConsumer,
  previewStatusLabel,
  updateWorkflowErrors,
} from './previewSession';
import type { ImportedObjPackage } from './objZipImport';

void test('session retains the single imported package until closed and all consumers release', async () => {
  let disposed = 0;
  let imports = 0;
  const imported = {
    dispose: () => {
      disposed++;
    },
  } as ImportedObjPackage;
  const session = await createPreviewSession(new Blob(), () => {
    imports++;
    return Promise.resolve(imported);
  });
  assert.equal(imports, 1);
  assert.equal(session.imported, imported);
  const preview = session.acquire();
  const render = session.acquire();
  session.close();
  assert.equal(session.isActive(), false);
  assert.equal(disposed, 0);
  preview();
  preview();
  assert.equal(disposed, 0);
  render();
  render();
  session.close();
  assert.equal(disposed, 1);
});

void test('owner suppresses stale imports and defers disposal for active consumers', async () => {
  const pending: ((value: ImportedObjPackage) => void)[] = [];
  const disposed: string[] = [];
  const owner = createPreviewSessionOwner(
    () => new Promise((resolve) => pending.push(resolve)),
  );
  const first = owner.replace(new Blob());
  const second = owner.replace(new Blob());
  pending[0]!({
    dispose: () => {
      disposed.push('first');
    },
  } as ImportedObjPackage);
  assert.equal(await first, null);
  assert.deepEqual(disposed, ['first']);
  pending[1]!({
    dispose: () => {
      disposed.push('second');
    },
  } as ImportedObjPackage);
  const session = (await second)!;
  const preview = session.acquire();
  const render = session.acquire();
  owner.close();
  assert.deepEqual(disposed, ['first']);
  preview();
  assert.deepEqual(disposed, ['first']);
  render();
  assert.deepEqual(disposed, ['first', 'second']);
});

void test('owner suppresses rejection from an abandoned import', async () => {
  let reject!: (error: Error) => void;
  const owner = createPreviewSessionOwner(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
  );
  const pending = owner.replace(new Blob());
  owner.close();
  reject(new Error('stale import'));
  assert.equal(await pending, null);
});

void test('a successful preview reload clears only the preview error', () => {
  const initial = { preview: 'Preview failed', render: 'Render failed' };
  const recovered = updateWorkflowErrors(initial, { type: 'preview-ready' });
  assert.deepEqual(recovered, { preview: null, render: 'Render failed' });
  assert.deepEqual(initial, {
    preview: 'Preview failed',
    render: 'Render failed',
  });
  const previewOnly = updateWorkflowErrors(
    { preview: 'Preview failed', render: null },
    { type: 'preview-ready' },
  );
  assert.deepEqual(previewOnly, { preview: null, render: null });
});

void test('preview status distinguishes loading, failure and ready', () => {
  assert.equal(previewStatusLabel('empty', false, false), 'No ZIP selected');
  assert.equal(previewStatusLabel('loading', false, false), 'Loading');
  assert.equal(
    previewStatusLabel('error', false, false),
    'Unable to process ZIP',
  );
  assert.equal(previewStatusLabel('ready', false, false), 'Preview ready');
  assert.equal(previewStatusLabel('ready', true, false), 'Processing');
  assert.equal(previewStatusLabel('ready', false, true), 'Generation complete');
});

void test('constructor failure releases its lease and reports the error', async () => {
  let disposed = 0;
  const session = await createPreviewSession(new Blob(), () =>
    Promise.resolve({
      dispose: () => {
        disposed++;
      },
    } as ImportedObjPackage),
  );
  const errors: unknown[] = [];
  const failure = new Error('WebGL unavailable');
  const cancel = startPreviewConsumer(
    session,
    () => {
      throw failure;
    },
    {
      ready: () => assert.fail('unexpected ready'),
      error: (error: unknown) => errors.push(error),
    },
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(errors, [failure]);
  session.close();
  assert.equal(disposed, 1);
  cancel();
});

void test('loading defers ready and disposal, and stale rejection is suppressed', async () => {
  let reject!: (error: Error) => void;
  let disposed = 0;
  const states: string[] = [];
  const session = await createPreviewSession(new Blob(), () =>
    Promise.resolve({
      dispose: () => {
        disposed++;
      },
    } as ImportedObjPackage),
  );
  const cancel = startPreviewConsumer(
    session,
    () => ({
      load: () =>
        new Promise<void>((_resolve, fail) => {
          reject = fail;
        }),
      dispose: () => {
        states.push('disposed');
      },
    }),
    {
      ready: () => {
        states.push('ready');
      },
      error: () => {
        states.push('error');
      },
    },
  );
  assert.deepEqual(states, []);
  cancel();
  session.close();
  assert.equal(disposed, 0);
  reject(new Error('stale'));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(states, ['disposed']);
  assert.equal(disposed, 1);
});

void test('active model load failure reports error and disposes the scene', async () => {
  const events: string[] = [];
  const session = await createPreviewSession(new Blob(), () =>
    Promise.resolve({
      dispose() {
        events.push('package disposed');
      },
    } as ImportedObjPackage),
  );
  const cancel = startPreviewConsumer(
    session,
    () => ({
      load: () => Promise.reject(new Error('load failed')),
      dispose: () => {
        events.push('scene disposed');
      },
    }),
    {
      ready: () => {
        events.push('ready');
      },
      error: (error) => {
        events.push((error as Error).message);
      },
    },
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(events, ['scene disposed', 'load failed']);
  session.close();
  cancel();
  assert.deepEqual(events, [
    'scene disposed',
    'load failed',
    'package disposed',
  ]);
});

void test('ready is emitted only after model loading resolves', async () => {
  let resolve!: () => void;
  const states: string[] = [];
  const session = await createPreviewSession(new Blob(), () =>
    Promise.resolve({ dispose() {} } as ImportedObjPackage),
  );
  const cancel = startPreviewConsumer(
    session,
    () => ({
      load: () =>
        new Promise<void>((done) => {
          resolve = done;
        }),
      dispose: () => {
        states.push('disposed');
      },
    }),
    {
      ready: () => {
        states.push('ready');
      },
      error: () => {
        states.push('error');
      },
    },
  );
  assert.deepEqual(states, []);
  resolve();
  await new Promise((done) => setTimeout(done, 0));
  assert.deepEqual(states, ['ready']);
  cancel();
  assert.deepEqual(states, ['ready', 'disposed']);
  session.close();
});

void test('releasing all consumers before close retains the package until close', async () => {
  let disposed = 0;
  const imported = {
    dispose: () => {
      disposed++;
    },
  } as ImportedObjPackage;
  const session = await createPreviewSession(new Blob(), () =>
    Promise.resolve(imported),
  );
  const release = session.acquire();
  release();
  assert.equal(disposed, 0);
  assert.equal(session.isActive(), true);
  session.close();
  assert.equal(disposed, 1);
});

void test('cancelling a pending load frees GPU resources at once but keeps the package until the load settles', async () => {
  let resolve!: () => void;
  let packageDisposed = 0;
  const events: string[] = [];
  const session = await createPreviewSession(new Blob(), () =>
    Promise.resolve({
      dispose: () => {
        packageDisposed++;
      },
    } as ImportedObjPackage),
  );
  const cancel = startPreviewConsumer(
    session,
    () => ({
      load: () =>
        new Promise<void>((done) => {
          resolve = done;
        }),
      discard: () => {
        events.push('discard');
      },
      dispose: () => {
        events.push('dispose');
      },
    }),
    { ready: () => events.push('ready'), error: () => events.push('error') },
  );
  cancel();
  cancel();
  session.close();
  assert.deepEqual(events, ['discard']);
  assert.equal(packageDisposed, 0);
  resolve();
  await new Promise((done) => setTimeout(done, 0));
  assert.deepEqual(events, ['discard', 'dispose']);
  assert.equal(packageDisposed, 1);
});
