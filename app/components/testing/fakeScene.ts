import { vi } from 'vitest';

export function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Stands in for SceneManager, which needs a real WebGL context. */
export class FakeScene {
  static instances: FakeScene[] = [];
  /** Tests replace these to hold a phase open. */
  static load: () => Promise<void>;
  static capture: (signal?: AbortSignal) => Promise<string>;

  discard = vi.fn();
  dispose = vi.fn();
  applyView = vi.fn();
  updateConfig = vi.fn();
  setDamping = vi.fn();
  setTurntableAngle = vi.fn();
  updateControls = vi.fn();
  render = vi.fn();
  resizePreview = vi.fn();

  constructor() {
    FakeScene.instances.push(this);
  }

  static reset() {
    FakeScene.instances = [];
    FakeScene.load = () => Promise.resolve();
    FakeScene.capture = () => Promise.resolve('frame');
  }

  loadModel() {
    return FakeScene.load();
  }

  captureFrames(_sink: unknown, signal?: AbortSignal) {
    return FakeScene.capture(signal);
  }

  snapshotView() {
    return {};
  }
}

export function fakePackage() {
  return {
    model: { name: 'fixture.obj', objPath: 'blob:obj', mtlPath: null },
    createLoadingManager: vi.fn(),
    dispose: vi.fn(),
  };
}

/** A capture that only ends when the job is aborted. */
export function captureUntilAborted(signal?: AbortSignal) {
  return new Promise<string>((_, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason as Error));
  });
}
