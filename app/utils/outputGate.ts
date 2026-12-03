export interface OutputGate {
  /** Vertical FOV (degrees) the preview camera needs to contain the gate. */
  previewFov: number;
  /** False when the preview FOV clamp makes the gate content approximate. */
  exact: boolean;
  /** Gate rectangle as fractions of the viewport (0..1, origin top-left). */
  gate: { x: number; y: number; width: number; height: number };
}

const MAX_PREVIEW_FOV = 179;

/**
 * Where the final render's frame lies inside the interactive preview. The
 * output keeps the configured vertical FOV at `gateAspect`; the preview shows
 * at least that region ("contain") with the same camera pose, so the gate
 * content is projected identically to the output.
 */
export function computeOutputGate(
  viewportWidth: number,
  viewportHeight: number,
  configFovDeg: number,
  gateAspect: number,
): OutputGate {
  const viewportAspect = viewportWidth / viewportHeight;
  if (gateAspect <= viewportAspect) {
    const width = gateAspect / viewportAspect;
    return {
      previewFov: configFovDeg,
      exact: true,
      gate: { x: (1 - width) / 2, y: 0, width, height: 1 },
    };
  }
  const half = Math.tan((configFovDeg * Math.PI) / 360);
  const required =
    (2 * Math.atan((half * gateAspect) / viewportAspect) * 180) / Math.PI;
  if (required <= MAX_PREVIEW_FOV) {
    // Gate height relative to the (widened) viewport height.
    const height = half / Math.tan((required * Math.PI) / 360);
    return {
      previewFov: required,
      exact: true,
      gate: { x: 0, y: (1 - height) / 2, width: 1, height },
    };
  }
  // The preview cannot widen enough: keep the clamp and fit the exact-aspect
  // gate inside the viewport; its content is only approximately faithful.
  const height = viewportAspect / gateAspect;
  return {
    previewFov: MAX_PREVIEW_FOV,
    exact: false,
    gate: { x: 0, y: (1 - height) / 2, width: 1, height },
  };
}
