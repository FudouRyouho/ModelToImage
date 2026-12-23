import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { FakeScene } from './fakeScene';

export const urlMocks = {
  create: vi.fn<() => string>(),
  revoke: vi.fn<(url: string) => void>(),
};

beforeEach(() => {
  FakeScene.reset();
  // jsdom has none of these.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  let urls = 0;
  urlMocks.create.mockReset().mockImplementation(() => `blob:fake-${++urls}`);
  urlMocks.revoke.mockReset();
  URL.createObjectURL = urlMocks.create;
  URL.revokeObjectURL = urlMocks.revoke;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
