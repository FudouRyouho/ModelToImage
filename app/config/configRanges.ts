// Single source of truth for numeric ranges (S5 "practical ranges").
// Used by the store (load + reducers), Settings/NumberInput and the
// generation guard. Do not duplicate these literals elsewhere.
export interface NumericRange {
  min: number;
  max: number;
  step: number;
  integer: boolean;
}

// Memory grows with pixels x frames. 1024 px was measured as safe; a build may
// unlock more with MTI_MAX_OUTPUT_SIZE, up to a ceiling that was not measured.
export const resolveMaxOutputSize = (raw: unknown): number => {
  const value = Number(raw);
  // Number() turns blank text into 0, which must not clamp to 512.
  if (!value || !Number.isSafeInteger(value)) return 1024;
  return Math.min(2048, Math.max(512, value));
};

export const CONFIG_RANGES = {
  fov: { min: 20, max: 120, step: 1, integer: false },
  ambientIntensity: { min: 0, max: 3, step: 0.05, integer: false },
  directionalIntensity: { min: 0, max: 5, step: 0.1, integer: false },
  // Optional camera aspect override; null means auto (output ratio).
  aspect: { min: 0.25, max: 4, step: 0.05, integer: false },
  // Default Size scales the normalized (1-unit) reference model.
  modelSize: { min: 0.1, max: 10, step: 0.1, integer: false },
  // Model Position per axis, in world units (reference model = 1 unit).
  modelPosition: { min: -10, max: 10, step: 0.1, integer: false },
  totalFrames: { min: 2, max: 360, step: 1, integer: true },
  // GIF delays are whole centiseconds: 50 is the fastest exact rate.
  fps: { min: 1, max: 50, step: 1, integer: false },
  outputSize: {
    min: 16,
    // `env` is undefined under node:test.
    max: resolveMaxOutputSize(import.meta.env?.MTI_MAX_OUTPUT_SIZE),
    step: 1,
    integer: true,
  },
  // Stored as the gif.js sampling interval: lower is better quality.
  gifQuality: { min: 1, max: 30, step: 1, integer: true },
} as const satisfies Record<string, NumericRange>;

export type RangeName = keyof typeof CONFIG_RANGES;

export const clampToRange = (
  range: NumericRange,
  value: unknown,
  fallback: number,
): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const v = range.integer ? Math.round(value) : value;
  return Math.min(range.max, Math.max(range.min, v));
};

export const isInRange = (range: NumericRange, value: unknown): boolean =>
  typeof value === 'number' &&
  Number.isFinite(value) &&
  value >= range.min &&
  value <= range.max &&
  (!range.integer || Number.isInteger(value));

// UI shows GIF quality as higher = better; storage keeps gif.js semantics.
const GIF_QUALITY_FLIP = CONFIG_RANGES.gifQuality.max + 1;
export const gifQualityToUi = (stored: number): number =>
  GIF_QUALITY_FLIP - stored;
export const gifQualityFromUi = (ui: number): number => GIF_QUALITY_FLIP - ui;

export type ParsedNumberInput =
  // empty / non-numeric: keep previous value
  | { kind: 'ignore' }
  // valid and in range: apply immediately
  | { kind: 'live'; value: number }
  // numeric but out of range: wait for commit
  | { kind: 'pending' };

export const parseNumberInput = (
  raw: string,
  range?: Pick<NumericRange, 'max' | 'min'>,
): ParsedNumberInput => {
  if (raw.trim() === '') return { kind: 'ignore' };
  const value = Number(raw);
  if (!Number.isFinite(value)) return { kind: 'ignore' };
  if (range && (value < range.min || value > range.max)) {
    return { kind: 'pending' };
  }
  return { kind: 'live', value };
};

// Aspect of the final PNG/GIF projection: the override, else output ratio.
export const resolveProjectionAspect = (config: {
  camera?: { aspect?: number | null };
  output: { width: number; height: number };
}): number =>
  config.camera?.aspect ?? config.output.width / config.output.height;

interface GuardConfig {
  camera?: { fov?: unknown; aspect?: unknown };
  lighting?: {
    ambient?: { intensity?: unknown };
    directional?: { intensity?: unknown };
  };
  model?: {
    defaultSize?: unknown;
    position?: { x?: unknown; y?: unknown; z?: unknown };
  };
  animation: { totalFrames: unknown; fps: unknown };
  output: { width: unknown; height: unknown; quality?: unknown };
}

const describe = (label: string, r: NumericRange) =>
  `${label} must be ${r.integer ? 'a whole number ' : ''}between ${r.min} and ${r.max}`;

// Returns a message for the first out-of-range generation value, or null.
export const findRangeError = (config: GuardConfig): string | null => {
  const checks: [string, NumericRange, unknown][] = [
    ['Total Frames', CONFIG_RANGES.totalFrames, config.animation.totalFrames],
    ['FPS', CONFIG_RANGES.fps, config.animation.fps],
    ['Output width', CONFIG_RANGES.outputSize, config.output.width],
    ['Output height', CONFIG_RANGES.outputSize, config.output.height],
    ['Camera FOV', CONFIG_RANGES.fov, config.camera?.fov],
    [
      'Ambient intensity',
      CONFIG_RANGES.ambientIntensity,
      config.lighting?.ambient?.intensity,
    ],
    [
      'Directional intensity',
      CONFIG_RANGES.directionalIntensity,
      config.lighting?.directional?.intensity,
    ],
    ['GIF quality', CONFIG_RANGES.gifQuality, config.output.quality],
  ];
  if (config.model?.defaultSize !== undefined) {
    checks.push([
      'Model size',
      CONFIG_RANGES.modelSize,
      config.model.defaultSize,
    ]);
  }
  for (const axis of ['x', 'y', 'z'] as const) {
    const value = config.model?.position?.[axis];
    if (value !== undefined) {
      checks.push([
        `Model position ${axis.toUpperCase()}`,
        CONFIG_RANGES.modelPosition,
        value,
      ]);
    }
  }
  const aspect = config.camera?.aspect;
  if (aspect !== null && aspect !== undefined) {
    checks.push(['Camera aspect', CONFIG_RANGES.aspect, aspect]);
  }
  for (const [label, range, value] of checks) {
    if (!isInRange(range, value)) return `${describe(label, range)}.`;
  }
  return null;
};
