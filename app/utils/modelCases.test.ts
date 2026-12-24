import assert from 'node:assert/strict';
import { test } from 'node:test';
import JSZip from 'jszip';
import { importObjZip } from './objZipImport';
import { MODEL_CASES, type ModelCase } from './testing/modelCases';

async function archive(files: ModelCase['files']) {
  const zip = new JSZip();
  for (const [path, content] of Object.entries(files))
    zip.file(path, content, { createFolders: false });
  return new Blob([
    new Uint8Array(await zip.generateAsync({ type: 'uint8array' })),
  ]);
}

for (const { name, files, error } of MODEL_CASES) {
  void test(`${name}: ${error ?? 'imports'}`, async () => {
    const imported = importObjZip(await archive(files));
    if (error) await assert.rejects(imported, { code: error });
    else (await imported).dispose();
  });
}

void test('a resource that fails to load is named after its file', async () => {
  const { files } = MODEL_CASES.find(({ name }) => name === 'nested folders')!;
  const pkg = await importObjZip(await archive(files));
  const manager = pkg.createLoadingManager();
  const failed: string[] = [];
  manager.onError = (url) => failed.push(url);
  manager.itemError(manager.resolveURL('a/b/textures/body.png'));
  pkg.dispose();
  assert.deepEqual(failed, ['a/b/textures/body.png']);
});
