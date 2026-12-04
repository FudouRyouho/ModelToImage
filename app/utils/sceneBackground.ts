import { Color } from 'three';
import type { ColorRepresentation } from 'three';
import { defaultConfig } from '~/config/customConfig';
import { normalizeSerializableColor } from '~/utils/colorSerialization';

export interface ClearState {
  /** sRGB hex (0xRRGGBB), the same interpretation as the Background input. */
  color: number;
  /** 1 = opaque color; 0 = transparent (PNG output / checkerboard preview). */
  alpha: 0 | 1;
}

interface ClearConfig {
  scene: { background: ColorRepresentation };
  output: { transparentBackground?: unknown };
}

/** Maps config to the renderer clear color: scene.background + transparency. */
export const resolveClearState = (config: ClearConfig): ClearState => ({
  color: normalizeSerializableColor(
    config.scene.background,
    defaultConfig.scene.background as number,
  ),
  alpha: config.output.transparentBackground === true ? 0 : 1,
});

/**
 * `Color#set(hex)` reads the hex as sRGB and stores it in the linear working
 * space; the renderer converts the clear color back to the output color space,
 * so the framebuffer pixel equals the configured hex.
 */
export const applyClearState = (
  renderer: { setClearColor(color: Color, alpha: number): void },
  state: ClearState,
): void => {
  renderer.setClearColor(new Color(state.color), state.alpha);
};
