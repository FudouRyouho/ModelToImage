import { useSyncExternalStore } from 'react';

/** Idle time after the last user interaction before the live turntable resumes. */
export const IDLE_RESUME_MS = 1500;

/**
 * Angle of output frame `index` out of `totalFrames`. Shared by the GIF frame
 * capture and the live preview turntable so both follow the same mapping.
 */
export const frameAngle = (index: number, totalFrames: number): number =>
  (index * Math.PI * 2) / totalFrames;

/** Frame shown after `elapsedSeconds` of running time: floor(t * fps) % total. */
export const liveFrameIndex = (
  elapsedSeconds: number,
  fps: number,
  totalFrames: number,
): number => {
  if (!(totalFrames > 0) || !(elapsedSeconds > 0) || !(fps > 0)) return 0;
  return Math.floor(elapsedSeconds * fps) % totalFrames;
};

/**
 * Running time of the live turntable. Time only accumulates while the user is
 * not interacting and for IDLE_RESUME_MS after the last interaction ended, so
 * the rotation freezes on interaction and resumes where it stopped.
 */
export class TurntableClock {
  private elapsed = 0;

  private last: number;

  private lastInteraction = -Infinity;

  private pressed = false;

  constructor(now: number) {
    this.last = now;
  }

  /** A discrete interaction (wheel, key). */
  interact(now: number): void {
    this.lastInteraction = now;
  }

  /** A pointer went down; paused until `release` plus the idle window. */
  press(): void {
    this.pressed = true;
  }

  release(now: number): void {
    this.pressed = false;
    this.lastInteraction = now;
  }

  /** Back to frame 0 (turntable off); interaction state is kept. */
  reset(now: number): void {
    this.elapsed = 0;
    this.last = now;
  }

  /** Advances to `now` and returns the frame index to display. */
  tick(now: number, fps: number, totalFrames: number): number {
    if (!this.pressed) {
      const runStart = Math.max(
        this.last,
        this.lastInteraction + IDLE_RESUME_MS,
      );
      if (now > runStart) this.elapsed += (now - runStart) / 1000;
    }
    this.last = Math.max(this.last, now);
    return liveFrameIndex(this.elapsed, fps, totalFrames);
  }
}

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

const subscribeReducedMotion = (notify: () => void): (() => void) => {
  if (typeof matchMedia === 'undefined') return () => {};
  const query = matchMedia(REDUCED_MOTION);
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
};

const reducedMotionSnapshot = (): boolean =>
  typeof matchMedia !== 'undefined' && matchMedia(REDUCED_MOTION).matches;

/** Live value of the user's prefers-reduced-motion setting. */
export const usePrefersReducedMotion = (): boolean =>
  useSyncExternalStore(
    subscribeReducedMotion,
    reducedMotionSnapshot,
    () => false,
  );
