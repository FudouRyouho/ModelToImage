import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { defaultConfig } from '../config/customConfig';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { frameAngle } from './turntable';
import {
  DAMPING_FACTOR,
  applyViewerDefaults,
  MODEL_CORE_FRACTION,
  targetBound,
  wheelZoomToCursor,
} from './viewerControls';
import {
  RENDER_RENDERER_MESSAGE,
  RendererCreationError,
  SceneManager,
  fitDistance,
  referenceFraming,
} from './SceneManager';

class TestProgressEvent extends Event {
  readonly lengthComputable: boolean;
  readonly loaded: number;
  readonly total: number;

  constructor(
    type: string,
    init: { lengthComputable?: boolean; loaded?: number; total?: number } = {},
  ) {
    super(type);
    this.lengthComputable = init.lengthComputable ?? false;
    this.loaded = init.loaded ?? 0;
    this.total = init.total ?? 0;
  }
}
Object.assign(globalThis, { ProgressEvent: TestProgressEvent });

function scene(): SceneManager {
  return Object.assign(Object.create(SceneManager.prototype), {
    isDisposed: false,
    currentObject: null,
    scene: new THREE.Scene(),
    prepareModel() {},
    config: defaultConfig,
    camera: new THREE.PerspectiveCamera(),
    controls: null,
    containerSized: false,
  }) as SceneManager;
}

const config = { name: 'fixture', mtlPath: null };
const objText = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n';

void test('concurrent catalog loads do not replace the shared LoadingManager callbacks', async () => {
  const manager = THREE.DefaultLoadingManager;
  const { onLoad, onError } = manager;
  const urls = [0, 1].map(() => URL.createObjectURL(new Blob([objText])));
  try {
    await Promise.all(
      urls.map((objPath) => scene().loadModel({ ...config, objPath })),
    );
    assert.equal(manager.onLoad, onLoad);
    assert.equal(manager.onError, onError);
  } finally {
    manager.onLoad = onLoad;
    manager.onError = onError;
    urls.forEach((url) => URL.revokeObjectURL(url));
  }
});

void test('an unrelated default-manager error does not fail a valid catalog load', async () => {
  const manager = THREE.DefaultLoadingManager;
  const { onLoad, onError } = manager;
  const objPath = URL.createObjectURL(new Blob([objText]));
  manager.itemStart('unrelated-preview-resource');
  try {
    const job = scene().loadModel({ ...config, objPath });
    manager.itemError('unrelated-preview-resource');
    manager.itemEnd('unrelated-preview-resource');
    await job;
  } finally {
    manager.onLoad = onLoad;
    manager.onError = onError;
    URL.revokeObjectURL(objPath);
  }
});

void test('renderer creation failure is labelled for the consumer that failed', () => {
  const canvas = {
    getContext: () => null,
    addEventListener() {},
    removeEventListener() {},
  } as unknown as HTMLCanvasElement;
  const manager = Object.create(SceneManager.prototype) as unknown as {
    setupRenderer(canvas: HTMLCanvasElement, preview: boolean): unknown;
  };
  const originalError = console.error;
  console.error = () => {};
  try {
    assert.throws(
      () => manager.setupRenderer(canvas, true),
      (error) =>
        error instanceof RendererCreationError &&
        error.target === 'preview' &&
        error.message.startsWith('The WebGL preview could not start.') &&
        error.cause instanceof Error,
    );
    assert.throws(
      () => manager.setupRenderer(canvas, false),
      (error) =>
        error instanceof RendererCreationError &&
        error.target === 'render' &&
        error.message === RENDER_RENDERER_MESSAGE &&
        !/preview/i.test(error.message) &&
        error.cause instanceof Error,
    );
  } finally {
    console.error = originalError;
  }
});

void test('releasing the renderer frees the context once and survives a later dispose', () => {
  const calls: string[] = [];
  const renderer = {
    dispose: () => calls.push('dispose'),
    forceContextLoss: () => calls.push('loss'),
    render: () => calls.push('render'),
    setSize: () => calls.push('setSize'),
  };
  const manager = Object.assign(Object.create(SceneManager.prototype), {
    isDisposed: false,
    rendererReleased: false,
    renderer,
    controls: null,
    scene: new THREE.Scene(),
  }) as SceneManager;
  manager.discard();
  manager.discard();
  manager.render();
  manager.resizePreview(10, 10);
  manager.dispose();
  assert.deepEqual(calls, ['dispose', 'loss']);
});

void test('interactive config updates change rig and projection without moving the camera', async () => {
  const manager = scene();
  const objPath = URL.createObjectURL(new Blob([objText]));
  try {
    await manager.loadModel({ ...config, objPath });
    const state = manager as unknown as {
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
    };
    const before = state.camera.position.clone();
    manager.updateConfig({
      camera: { ...defaultConfig.camera, fov: 42 },
      model: { defaultSize: 2, position: { x: 0.5, y: 0, z: 0 } },
    });
    const rig = state.scene.children[0]!;
    const box = new THREE.Box3().setFromObject(rig);
    assert.equal(state.camera.fov, 42);
    assert.ok(state.camera.position.equals(before));
    assert.ok(Math.abs(box.getSize(new THREE.Vector3()).x - 2) < 1e-9);
    assert.ok(Math.abs(box.getCenter(new THREE.Vector3()).x - 0.5) < 1e-9);
  } finally {
    URL.revokeObjectURL(objPath);
  }
});

void test('camera view snapshots retain orbit and zoom independently of later changes', () => {
  const manager = scene();
  const state = manager as unknown as {
    camera: THREE.PerspectiveCamera;
    controls: { target: THREE.Vector3; update(): void };
  };
  state.camera.position.set(2, 3, 4);
  state.controls = { target: new THREE.Vector3(0.1, 0.2, 0.3), update() {} };
  const view = manager.snapshotView();
  state.camera.position.set(7, 8, 9);
  state.controls.target.set(0, 0, 0);
  assert.deepEqual(view.position, { x: 2, y: 3, z: 4 });
  assert.deepEqual(view.target, { x: 0.1, y: 0.2, z: 0.3 });
});

const legacyDistance = (maxDim: number, fovDeg: number) =>
  (maxDim / (2 * Math.tan((fovDeg * Math.PI) / 180 / 2))) * 2;

void test('fitDistance keeps landscape and square framing unchanged', () => {
  for (const aspect of [1, 1.5, 2, 4]) {
    for (const fov of [20, 75, 120]) {
      assert.ok(
        Math.abs(fitDistance(3, fov, aspect) - legacyDistance(3, fov)) < 1e-9,
      );
    }
  }
});

void test('fitDistance moves back for portrait and never clips a sphere', () => {
  for (const aspect of [0.25, 0.5, 0.75]) {
    for (const fov of [20, 75, 120]) {
      const maxDim = 2;
      const distance = fitDistance(maxDim, fov, aspect);
      assert.ok(distance > legacyDistance(maxDim, fov));
      const v = (fov * Math.PI) / 180;
      const h = 2 * Math.atan(Math.tan(v / 2) * aspect);
      const half = Math.min(v, h) / 2;
      assert.ok(distance * Math.sin(half) >= maxDim / 2);
    }
  }
});

void test('referenceFraming fits a 1-unit model and derives clip planes and zoom bounds', () => {
  const f = referenceFraming(75, 2);
  assert.equal(f.distance, fitDistance(1, 75, 2));
  assert.equal(f.near, f.distance / 100);
  assert.equal(f.far, f.distance + 100);
  assert.ok(f.minDistance >= 0.25 * f.distance);
  assert.ok(f.maxDistance >= 6 * f.distance);
  assert.ok(referenceFraming(75, 0.5).distance > f.distance);
});

const UNIT_RADIUS = Math.sqrt(3) / 2;

void test('referenceFraming keeps the camera outside the unit reference bounding sphere', () => {
  for (const [fov, aspect] of [
    [75, 1],
    [20, 0.25],
    [120, 4],
  ] as const) {
    assert.ok(
      referenceFraming(fov, aspect).minDistance >= UNIT_RADIUS,
      `${fov}/${aspect}`,
    );
  }
});

void test('referenceFraming orbit bounds follow Default Size, position and radius', () => {
  const base = referenceFraming(75, 1);
  const sized = referenceFraming(75, 1, { defaultSize: 2 });
  assert.ok(sized.minDistance >= 1.05 * 2 * UNIT_RADIUS - 1e-9);
  const moved = referenceFraming(75, 1, {
    defaultSize: 1,
    position: { x: 3, y: 4, z: 0 },
  });
  assert.ok(moved.minDistance >= 1.05 * (5 + UNIT_RADIUS) - 1e-9);
  const flat = referenceFraming(75, 1, { radius: 0.5 });
  assert.ok(flat.minDistance < base.minDistance);
  assert.ok(flat.minDistance >= 1.05 * 0.5 - 1e-9);
  for (const f of [base, sized, moved, flat]) {
    assert.ok(f.maxDistance >= 2 * f.minDistance - 1e-9);
    assert.ok(f.maxDistance >= 6 * f.distance - 1e-9);
    assert.ok(f.minDistance >= 0.25 * f.distance - 1e-9);
  }
});

void test('interactive preview widens its FOV to contain the output gate without moving the camera', () => {
  const calls: unknown[] = [];
  const camera = new THREE.PerspectiveCamera(75, 1, 0.1, 100);
  camera.position.set(1, 2, 3);
  const manager = Object.assign(Object.create(SceneManager.prototype), {
    isDisposed: false,
    rendererReleased: false,
    renderer: {
      setSize: (...args: unknown[]) => calls.push(args),
      setClearColor() {},
    },
    controls: { target: new THREE.Vector3(), update() {} },
    camera,
    config: {
      ...defaultConfig,
      output: { ...defaultConfig.output, width: 1024, height: 256 },
    },
    containerSized: false,
    pendingFit: false,
  }) as SceneManager;
  const before = camera.position.clone();
  manager.resizePreview(400, 800);
  assert.ok(camera.fov > 75);
  assert.equal(camera.aspect, 0.5);
  assert.ok(camera.position.equals(before));
  manager.updateConfig({
    output: { ...defaultConfig.output, width: 512, height: 1024 },
  });
  assert.equal(camera.fov, 75);
  assert.ok(camera.position.equals(before));
});

void test('updateConfig re-applies the clear color and alpha to a live renderer', () => {
  const calls: { hex: number; alpha: number }[] = [];
  const manager = scene();
  Object.assign(manager, {
    rendererReleased: false,
    renderer: {
      setSize() {},
      setClearColor: (color: THREE.Color, alpha: number) =>
        calls.push({ hex: color.getHex(), alpha }),
    },
  });
  manager.updateConfig({
    scene: { ...defaultConfig.scene, background: 0x445566 },
  });
  manager.updateConfig({
    output: { ...defaultConfig.output, transparentBackground: true },
  });
  assert.deepEqual(calls, [
    { hex: 0x445566, alpha: 1 },
    { hex: 0x445566, alpha: 0 },
  ]);
});

void test('captureFrames rotates the root by frameAngle on the configured axis only', async () => {
  for (const axis of ['x', 'y', 'z'] as const) {
    const root = new THREE.Group();
    const seen: number[][] = [];
    const manager = scene();
    Object.assign(manager, {
      currentObject: root,
      rendererReleased: false,
      config: {
        ...defaultConfig,
        animation: {
          ...defaultConfig.animation,
          totalFrames: 7,
          rotationAxis: axis,
        },
      },
      renderer: {
        render: () =>
          seen.push([root.rotation.x, root.rotation.y, root.rotation.z]),
        domElement: { toDataURL: () => 'frame' },
      },
    });
    let added = 0;
    const first = await manager.captureFrames(() => {
      added++;
      return Promise.resolve();
    });
    assert.equal(added, 7);
    assert.equal(first, 'frame');
    seen.forEach((rotation, i) => {
      const expected = [0, 0, 0];
      expected['xyz'.indexOf(axis)] = frameAngle(i, 7);
      assert.deepEqual(rotation, expected);
      assert.equal(frameAngle(i, 7), (i * Math.PI * 2) / 7);
    });
  }
});

void test('setTurntableAngle rotates only the root on one axis and zero resets it', () => {
  const root = new THREE.Group();
  const manager = scene();
  Object.assign(manager, { currentObject: root });
  manager.setTurntableAngle(1.5, 'z');
  assert.deepEqual(
    [root.rotation.x, root.rotation.y, root.rotation.z],
    [0, 0, 1.5],
  );
  manager.setTurntableAngle(0.5, 'x');
  assert.deepEqual(
    [root.rotation.x, root.rotation.y, root.rotation.z],
    [0.5, 0, 0],
  );
  manager.setTurntableAngle(0, 'x');
  assert.deepEqual(
    [root.rotation.x, root.rotation.y, root.rotation.z],
    [0, 0, 0],
  );
});

// ---- Viewer controls: pan, damping, reset ---------------------------------

interface ViewerInternals {
  controls: OrbitControls;
  fitCamera(): void;
}

const controlsOf = (manager: SceneManager): OrbitControls =>
  (manager as unknown as ViewerInternals).controls;

interface SceneOptions {
  defaultSize?: number;
  position?: { x: number; y: number; z: number };
  radius?: number;
}

function interactiveScene({
  defaultSize = 1,
  position = { x: 0, y: 0, z: 0 },
  radius,
}: SceneOptions = {}): SceneManager {
  const documentLike = new EventTarget();
  const element = Object.assign(new EventTarget(), {
    clientHeight: 600,
    clientWidth: 800,
    style: {},
    ownerDocument: documentLike,
    setPointerCapture() {},
    releasePointerCapture() {},
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 800,
      height: 600,
    }),
  }) as unknown as HTMLCanvasElement;
  // Same wiring order as the SceneManager constructor.
  const wheel = wheelZoomToCursor(element);
  const camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 1000);
  const controls = new OrbitControls(camera, element);
  applyViewerDefaults(controls);
  wheel.attach(controls);
  const manager = Object.assign(Object.create(SceneManager.prototype), {
    isDisposed: false,
    currentObject: null,
    scene: new THREE.Scene(),
    config: {
      ...defaultConfig,
      model: { ...defaultConfig.model, defaultSize, position },
    },
    modelRadius: radius,
    camera,
    controls,
    containerSized: true,
  }) as SceneManager;
  (manager as unknown as ViewerInternals).fitCamera();
  return manager;
}

const near = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) <= eps, `${a} !== ${b}`);

type View = ReturnType<SceneManager['snapshotView']>;

function viewFrustum(view: View): THREE.Frustum {
  const camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 1000);
  camera.position.set(view.position.x, view.position.y, view.position.z);
  camera.lookAt(view.target.x, view.target.y, view.target.z);
  camera.updateMatrixWorld();
  return new THREE.Frustum().setFromProjectionMatrix(
    camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse),
  );
}

const point = (v: THREE.Vector3Like) => new THREE.Vector3(v.x, v.y, v.z);

/** Independent oracle: the model's core sphere (half the bounding radius) is in view. */
function coreVisible(
  view: View,
  center: THREE.Vector3Like,
  radius: number,
): boolean {
  return viewFrustum(view).intersectsSphere(
    new THREE.Sphere(point(center), MODEL_CORE_FRACTION * radius),
  );
}

/** Independent oracle: the model's center is inside the view. */
const centerVisible = (view: View, center: THREE.Vector3Like): boolean =>
  viewFrustum(view).containsPoint(point(center));

const wheelEvent = (x: number, y: number, deltaY: number) =>
  Object.assign(new Event('wheel', { cancelable: true }), {
    deltaY,
    deltaMode: 0,
    clientX: x,
    clientY: y,
    ctrlKey: false,
  });

/**
 * Public interactions only: pan, orbit and zoom. At the fitted and the
 * farthest zoom the model's center must stay in view; at every zoom, including
 * the closest, its core must.
 */
function hammer(
  manager: SceneManager,
  core: () => boolean,
  center: () => boolean,
): void {
  const directions: [number, number][] = [
    [5, 5],
    [-5, 5],
    [-5, -5],
    [5, -5],
    [5, 0],
    [0, -5],
  ];
  for (const zoomFactor of [1, 0.5, 0.001, 1000]) {
    for (const [x, y] of directions) {
      manager.zoom(zoomFactor);
      for (let i = 0; i < 30; i++) manager.pan(x, y);
      const label = `pan ${x},${y} zoom x${zoomFactor}`;
      assert.ok(core(), `core visible after ${label}`);
      if (zoomFactor === 1 || zoomFactor === 1000)
        assert.ok(center(), `center visible after ${label}`);
    }
  }
  manager.orbit(1.1, 0.4);
  for (const [x, y] of directions) {
    for (let i = 0; i < 30; i++) manager.pan(x, y);
    assert.ok(core(), `core visible after orbit + pan ${x},${y}`);
  }
}

void test('viewer controls: fixed pan, damping defaults; cursor zoom is armed by the wheel only', () => {
  const controls = controlsOf(interactiveScene());
  assert.equal(controls.enablePan, true);
  assert.equal(controls.screenSpacePanning, true);
  assert.equal(controls.enableDamping, true);
  assert.equal(controls.dampingFactor, DAMPING_FACTOR);
  assert.equal(controls.zoomToCursor, false);
  assert.deepEqual(
    [controls.mouseButtons.RIGHT, controls.touches.TWO],
    [THREE.MOUSE.PAN, THREE.TOUCH.DOLLY_PAN],
  );
});

void test('the wheel zooms to the cursor, then the mode disarms for other zooms', () => {
  const manager = interactiveScene();
  const controls = controlsOf(manager);
  const element = controls.domElement as unknown as EventTarget;
  const fitted = manager.snapshotView();
  // Wheel at an off-centre point: the target follows the pointer ray.
  element.dispatchEvent(wheelEvent(650, 120, -100));
  manager.updateControls();
  const afterWheel = manager.snapshotView();
  assert.ok(
    Math.hypot(
      afterWheel.target.x - fitted.target.x,
      afterWheel.target.y - fitted.target.y,
    ) > 1e-3,
    'wheel zoom moved the target toward the cursor',
  );
  assert.equal(controls.zoomToCursor, false, 'disarmed after the update');
  // Later zoom paths (buttons, +/- keys, middle drag, pinch) stay centred.
  manager.zoom(0.8);
  assert.deepEqual(manager.snapshotView().target, afterWheel.target);
  manager.updateControls();
  assert.deepEqual(manager.snapshotView().target, afterWheel.target);
  // A wheel at the exact centre keeps the target.
  const centred = interactiveScene();
  const centredElement = controlsOf(centred)
    .domElement as unknown as EventTarget;
  centredElement.dispatchEvent(wheelEvent(400, 300, -100));
  centred.updateControls();
  near(centred.snapshotView().target.x, 0, 1e-9);
  near(centred.snapshotView().target.y, 0, 1e-9);
});

void test('a middle-drag style dolly (no wheel) never zooms to the cursor', () => {
  const manager = interactiveScene();
  const controls = controlsOf(manager);
  const internals = controls as unknown as {
    _dollyIn(scale: number): void;
    _updateZoomParameters(x: number, y: number): void;
  };
  internals._updateZoomParameters(650, 120);
  internals._dollyIn(0.9);
  manager.updateControls();
  assert.deepEqual(manager.snapshotView().target, { x: 0, y: 0, z: 0 });
});

void test('pan moves camera and target together and stays in the view bound', () => {
  const manager = interactiveScene();
  const before = manager.snapshotView();
  manager.pan(0.1, 0);
  const after = manager.snapshotView();
  assert.ok(after.target.x > before.target.x);
  near(after.position.x - after.target.x, before.position.x - before.target.x);
  near(after.position.z - after.target.z, before.position.z - before.target.z);
  for (let i = 0; i < 200; i++) manager.pan(5, -5);
  const { target, position } = manager.snapshotView();
  const distance = Math.hypot(
    position.x - target.x,
    position.y - target.y,
    position.z - target.z,
  );
  const bound = targetBound({
    center: { x: 0, y: 0, z: 0 },
    radius: Math.sqrt(3) / 2,
    distance,
    fovDeg: 50,
    aspect: 800 / 600,
  });
  near(Math.hypot(target.x, target.y, target.z), bound, 1e-6);
  // The view direction is kept while the pose slides along the bound.
  near(position.z - target.z, before.position.z - before.target.z, 1e-6);
});

void test('the model stays in view under extreme pans, zoom and orbit (model at the origin)', () => {
  const radius = 0.7;
  const manager = interactiveScene({ radius });
  const origin = { x: 0, y: 0, z: 0 };
  hammer(
    manager,
    () => coreVisible(manager.snapshotView(), origin, radius),
    () => centerVisible(manager.snapshotView(), origin),
  );
});

void test('the model stays in view with a nonzero Model Position and Default Size', () => {
  const position = { x: 0.8, y: -0.4, z: 0.3 };
  const radius = 0.7;
  const defaultSize = 2;
  const manager = interactiveScene({ radius, position, defaultSize });
  assert.ok(
    centerVisible(manager.snapshotView(), position),
    'the fitted view shows the model',
  );
  hammer(
    manager,
    () => coreVisible(manager.snapshotView(), position, radius * defaultSize),
    () => centerVisible(manager.snapshotView(), position),
  );
});

void test('wheel zoom at the pan limit cannot push the model out of view', () => {
  const position = { x: -0.5, y: 0.2, z: 0 };
  const radius = 0.6;
  const manager = interactiveScene({ radius, position });
  const element = controlsOf(manager).domElement as unknown as EventTarget;
  for (let i = 0; i < 40; i++) manager.pan(-5, 5);
  for (let i = 0; i < 60; i++) {
    element.dispatchEvent(wheelEvent(790, 10, -120));
    manager.updateControls();
    assert.ok(
      coreVisible(manager.snapshotView(), position, radius),
      `visible after wheel zoom ${i}`,
    );
  }
});

void test('a model already outside the fitted view is never made less reachable', () => {
  const position = { x: 6, y: 0, z: 0 };
  const manager = interactiveScene({ radius: 0.7, position });
  const fitted = manager.snapshotView();
  for (const [x, y] of [
    [5, 0],
    [-5, 0],
    [0, 5],
    [0, -5],
  ] as const) {
    for (let i = 0; i < 60; i++) manager.pan(x, y);
    const { target } = manager.snapshotView();
    assert.ok(
      Math.hypot(target.x - 6, target.y, target.z) <= 6 + 1e-9,
      `target is no farther from the model than the fitted target (${x},${y})`,
    );
  }
  manager.resetView();
  assert.deepEqual(manager.snapshotView(), fitted);
});

void test('centered zoom keeps the target and view direction after a pan', () => {
  const manager = interactiveScene();
  manager.pan(0.2, 0.1);
  const before = manager.snapshotView();
  const direction = (v: ReturnType<SceneManager['snapshotView']>) =>
    new THREE.Vector3(
      v.position.x - v.target.x,
      v.position.y - v.target.y,
      v.position.z - v.target.z,
    );
  manager.zoom(0.8);
  const after = manager.snapshotView();
  assert.deepEqual(after.target, before.target);
  const a = direction(before);
  const b = direction(after);
  near(b.length(), a.length() * 0.8, 1e-9);
  near(b.clone().normalize().dot(a.clone().normalize()), 1, 1e-12);
});

void test('resetView restores the exact fitted pose after orbit, pan and zoom', () => {
  const manager = interactiveScene();
  const fitted = manager.snapshotView();
  manager.orbit(0.7, -0.3);
  manager.pan(0.3, -0.2);
  manager.zoom(0.5);
  assert.notDeepEqual(manager.snapshotView(), fitted);
  manager.resetView();
  assert.deepEqual(manager.snapshotView(), fitted);
});

void test('resetView cancels pending damping inertia', () => {
  const manager = interactiveScene();
  const fitted = manager.snapshotView();
  const internals = controlsOf(manager) as unknown as {
    _panOffset: THREE.Vector3;
    _rotateLeft(angle: number): void;
  };
  internals._rotateLeft(1);
  internals._panOffset.set(1, 1, 0);
  manager.updateControls();
  assert.notDeepEqual(manager.snapshotView(), fitted);
  internals._rotateLeft(1);
  internals._panOffset.set(1, 1, 0);
  manager.resetView();
  for (let i = 0; i < 60; i++) manager.updateControls();
  assert.deepEqual(manager.snapshotView(), fitted);
  assert.equal(controlsOf(manager).enableDamping, true);
});

void test('setDamping toggles inertia without touching the factor', () => {
  const manager = interactiveScene();
  manager.setDamping(false);
  assert.equal(controlsOf(manager).enableDamping, false);
  manager.setDamping(true);
  assert.equal(controlsOf(manager).enableDamping, true);
  assert.equal(controlsOf(manager).dampingFactor, DAMPING_FACTOR);
});

void test('pan, reset and damping are no-ops without controls', () => {
  const manager = scene();
  assert.doesNotThrow(() => {
    manager.pan(1, 1);
    manager.resetView();
    manager.setDamping(false);
  });
});

void test('captureFrames stops between frames once the signal aborts', async () => {
  const controller = new AbortController();
  let rendered = 0;
  const manager = scene();
  Object.assign(manager, {
    currentObject: new THREE.Group(),
    rendererReleased: false,
    renderer: {
      render: () => {
        if (++rendered === 3) controller.abort();
      },
      domElement: { toDataURL: () => 'frame' },
    },
  });
  await assert.rejects(
    manager.captureFrames(() => Promise.resolve(), controller.signal),
    {
      name: 'AbortError',
    },
  );
  assert.equal(rendered, 3);
  await assert.rejects(
    manager.captureFrames(() => Promise.resolve(), controller.signal),
    {
      name: 'AbortError',
    },
  );
  assert.equal(rendered, 3);
});

void test('captureFrames reports each captured frame', async () => {
  const seen: string[] = [];
  const manager = scene();
  Object.assign(manager, {
    currentObject: new THREE.Group(),
    rendererReleased: false,
    config: {
      ...defaultConfig,
      animation: { ...defaultConfig.animation, totalFrames: 3 },
    },
    renderer: { render() {}, domElement: { toDataURL: () => 'frame' } },
  });
  await manager.captureFrames(
    () => {
      seen.push('frame');
      return Promise.resolve();
    },
    undefined,
    (done, total) => seen.push(`${done}/${total}`),
  );
  assert.deepEqual(seen, ['frame', '1/3', 'frame', '2/3', 'frame', '3/3']);
});

void test('loading an OBJ without geometry fails with a readable message', async () => {
  const objPath = URL.createObjectURL(new Blob(['# empty']));
  try {
    await assert.rejects(
      scene().loadModel({ ...config, objPath }),
      /no geometry/,
    );
  } finally {
    URL.revokeObjectURL(objPath);
  }
});
