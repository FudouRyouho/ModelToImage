import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeProgress } from './generationProgress';

void test('phases without a measurable amount are indeterminate', () => {
  assert.deepEqual(describeProgress({ phase: 'loading' }), {
    name: 'Loading model',
    label: 'Loading model',
  });
  assert.deepEqual(describeProgress({ phase: 'saving' }), {
    name: 'Saving files',
    label: 'Saving files',
  });
});

void test('rendering reports frames and encoding reports a percentage', () => {
  assert.deepEqual(
    describeProgress({ phase: 'rendering', done: 12, total: 90 }),
    { name: 'Rendering', label: 'Rendering 12/90', percent: 13 },
  );
  assert.deepEqual(describeProgress({ phase: 'encoding', ratio: 0.404 }), {
    name: 'Encoding',
    label: 'Encoding 40%',
    percent: 40,
  });
});
