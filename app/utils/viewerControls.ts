/**
 * Fixed behavior of the interactive viewer (pan, reset, damping, shortcuts).
 * These are not user settings: nothing here reads or writes the config.
 */

import type { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export const DAMPING_FACTOR = 0.12;

/** Keyboard orbit step in radians. */
export const ORBIT_STEP = 0.1;

/** Keyboard pan step as a fraction of the visible view height. */
export const PAN_STEP = 0.05;

export const ZOOM_IN_FACTOR = 0.8;
export const ZOOM_OUT_FACTOR = 1.25;

/**
 * Pan (right-drag, Shift/Ctrl/Meta+drag, two-finger touch) and damping. Cursor
 * zoom stays off here; see wheelZoomToCursor. Fixed behavior, not config.
 */
export const applyViewerDefaults = (controls: OrbitControls): void => {
  controls.enablePan = true;
  controls.screenSpacePanning = true;
  controls.enableDamping = true;
  controls.dampingFactor = DAMPING_FACTOR;
  controls.zoomToCursor = false;
};

export const VIEWER_SHORTCUTS_ID = 'mti-viewer-shortcuts';

export const VIEWER_SHORTCUTS =
  'Drag: orbit · Right-drag or Shift+drag: pan · Wheel: zoom · Arrows: orbit · Shift+Arrows: pan · +/−: zoom · F or 0: reset view · Double-click: reset';

/** Fraction of the model radius that stays reachable when zoomed in. */
export const MODEL_CORE_FRACTION = 0.5;

/**
 * How far the orbit target may stray from the model's center, so the model
 * is never lost:
 * - zoomed out or at the fitted zoom, the model's center stays inside the
 *   view (the narrower visible half extent at the camera-target distance);
 * - zoomed in, the half extent shrinks below the model, so the target may
 *   still roam the model's core (half the bounding radius) to inspect any
 *   part without the whole model fitting.
 * It never excludes the fitted target (the origin), so a Model Position that
 * already moves the model off the fitted view stays reachable.
 */
export const targetBound = ({
  center,
  radius,
  distance,
  fovDeg,
  aspect,
}: {
  center: Vec3;
  radius: number;
  distance: number;
  fovDeg: number;
  aspect: number;
}): number => {
  // The model may sit nearer the camera than the target (up to the target's
  // own distance from it), where the view is narrower: solve
  // d <= t * (distance - d) for the offset d, with t the narrower half-angle.
  const t = Math.tan((fovDeg * Math.PI) / 360) * Math.min(1, aspect);
  const half = (distance * t) / (1 + t);
  return Math.max(
    Math.hypot(center.x, center.y, center.z),
    MODEL_CORE_FRACTION * radius,
    half,
  );
};

/** Closest point to `point` inside the ball of `radius` about `center`. */
export const clampToSphere = (
  point: Vec3,
  radius: number,
  center: Vec3 = { x: 0, y: 0, z: 0 },
): Vec3 => {
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  const dz = point.z - center.z;
  const length = Math.hypot(dx, dy, dz);
  if (!(length > radius)) return { x: point.x, y: point.y, z: point.z };
  const scale = radius / length;
  return {
    x: center.x + dx * scale,
    y: center.y + dy * scale,
    z: center.z + dz * scale,
  };
};

/**
 * Wheel-only zoom to the cursor. OrbitControls applies `zoomToCursor` to every
 * zoom path (middle drag, pinch), so it stays off and this listener arms it
 * for wheel events only. It must be registered before OrbitControls' own
 * wheel listener; the owner disarms it after the next controls update.
 */
export const wheelZoomToCursor = (
  element: EventTarget,
): { attach(controls: OrbitControls): void; dispose(): void } => {
  let controls: OrbitControls | null = null;
  const onWheel = (): void => {
    if (controls) controls.zoomToCursor = true;
  };
  element.addEventListener('wheel', onWheel, { capture: true, passive: true });
  return {
    attach(next) {
      controls = next;
    },
    dispose() {
      controls = null;
      element.removeEventListener('wheel', onWheel, { capture: true });
    },
  };
};

/** Fitted pose of a view: looking at the origin from +z at `distance`. */
export const initialPose = (
  distance: number,
): { position: Vec3; target: Vec3 } => ({
  position: { x: 0, y: 0, z: distance },
  target: { x: 0, y: 0, z: 0 },
});

export type ViewerAction =
  | { type: 'orbit'; horizontal: number; vertical: number }
  | { type: 'pan'; x: number; y: number }
  | { type: 'reset' }
  | { type: 'zoom'; factor: number };

export interface KeyLike {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

/** `x`/`y` are fractions of view height; +x is camera-right, +y camera-up. */
const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
};

/**
 * Maps a key press on the focused canvas to a viewer action, or null when the
 * key is not ours (Tab, Escape and every Ctrl/Alt/Meta combo stay untouched).
 */
export const keyToViewerAction = (press: KeyLike): ViewerAction | null => {
  if (press.ctrlKey || press.altKey || press.metaKey) return null;
  const arrow = ARROWS[press.key];
  if (arrow) {
    const [x, y] = arrow;
    return press.shiftKey
      ? { type: 'pan', x: x * PAN_STEP, y: y * PAN_STEP }
      : {
          type: 'orbit',
          horizontal: x * ORBIT_STEP,
          vertical: y === 0 ? 0 : -y * ORBIT_STEP,
        };
  }
  // Shift is how "+" is typed on many layouts, so it is not excluded here.
  if (press.key === '+' || press.key === '=')
    return { type: 'zoom', factor: ZOOM_IN_FACTOR };
  if (press.key === '-') return { type: 'zoom', factor: ZOOM_OUT_FACTOR };
  if (press.key === 'f' || press.key === 'F' || press.key === '0')
    return { type: 'reset' };
  return null;
};
