import { createSlice } from '@reduxjs/toolkit';
import type { PayloadAction } from '@reduxjs/toolkit';
import { CONFIG_VERSION, defaultConfig } from '~/config/customConfig';
import { CONFIG_RANGES, clampToRange } from '~/config/configRanges';
import type { customConfig } from '~/config/customConfig';
import type { RootState } from './store';
import { Color } from 'three';
import type { ColorRepresentation } from 'three';
import { normalizeSerializableColor } from '~/utils/colorSerialization';

interface Vector3Update {
  x?: number;
  y?: number;
  z?: number;
}

interface LightingUpdate {
  color?: ColorRepresentation;
  intensity?: number;
  position?: Vector3Update;
}

type ConfigState = customConfig;

const normalizeColor = (
  value: unknown,
  fallback: ColorRepresentation,
): number =>
  normalizeSerializableColor(
    value,
    normalizeSerializableColor(fallback, 0x000000),
  );

// Converts legacy persisted colors (e.g. JSON-serialized THREE.Color) in memory
// only; stored data is not rewritten until the next regular save.
const normalizeConfigColors = (config: ConfigState): ConfigState => ({
  ...config,
  scene: {
    ...config.scene,
    background: normalizeColor(
      config.scene?.background,
      defaultConfig.scene.background,
    ),
  },
  lighting: {
    ...config.lighting,
    ambient: {
      ...config.lighting?.ambient,
      color: normalizeColor(
        config.lighting?.ambient?.color,
        defaultConfig.lighting.ambient.color,
      ),
    },
    directional: {
      ...config.lighting?.directional,
      color: normalizeColor(
        config.lighting?.directional?.color,
        defaultConfig.lighting.directional.color,
      ),
    },
  },
});

type PlainRecord = Record<string, unknown>;
type Migration = (config: PlainRecord) => PlainRecord;

const isPlainRecord = (value: unknown): value is PlainRecord =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype ||
    Object.getPrototypeOf(value) === null);

const without = (record: PlainRecord, key: string): PlainRecord => {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
};

// Migration N transforms a version-N config into version N+1. Later tasks add
// entries here to remove or rename keys. Version 0 = legacy unversioned data;
// out-of-range numbers (e.g. GIF quality > 30) are clamped by sanitizeNumbers.
export const CONFIG_MIGRATIONS: Record<number, Migration> = {
  0: (config) => config,
  // v2 removes controls that never affected output (fog, preview size,
  // model scale, camera position) and turns the ineffective legacy camera
  // aspect into "auto" (null). Everything else, including unknown keys, stays.
  1: (config) => {
    const next: PlainRecord = without(config, 'preview');
    if (isPlainRecord(next.scene)) next.scene = without(next.scene, 'fog');
    if (isPlainRecord(next.model)) next.model = without(next.model, 'scale');
    if (isPlainRecord(next.camera)) {
      const camera = without(next.camera, 'position');
      if ('aspect' in camera) camera.aspect = null;
      next.camera = camera;
    }
    return next;
  },
};

export const migrateConfig = (
  stored: PlainRecord,
  migrations: Record<number, Migration> = CONFIG_MIGRATIONS,
  target: number = CONFIG_VERSION,
): PlainRecord => {
  let current = stored;
  let version =
    typeof stored.version === 'number' && Number.isFinite(stored.version)
      ? stored.version
      : 0;
  while (version < target) {
    const migrate = migrations[version];
    current = migrate ? migrate(current) : current;
    version += 1;
  }
  return { ...current, version: Math.max(version, target) };
};

// Stored values win; missing keys take defaults; stored-only keys are kept.
// A stored value whose type differs from the default's primitive type (e.g.
// null from a serialized Infinity) falls back to the default.
const mergeWithDefaults = (defaults: unknown, stored: unknown): unknown => {
  // A null default marks an optional value (e.g. camera.aspect): keep stored.
  if (defaults === null) return stored === undefined ? null : stored;
  if (isPlainRecord(defaults)) {
    if (!isPlainRecord(stored)) return defaults;
    const out: PlainRecord = { ...stored };
    for (const key of Object.keys(defaults)) {
      out[key] =
        key in stored
          ? mergeWithDefaults(defaults[key], stored[key])
          : defaults[key];
    }
    return out;
  }
  return typeof stored === typeof defaults ? stored : defaults;
};

const sanitizeNumbers = (config: ConfigState): ConfigState => {
  const R = CONFIG_RANGES;
  const d = defaultConfig;
  return {
    ...config,
    camera: {
      ...config.camera,
      fov: clampToRange(R.fov, config.camera.fov, d.camera.fov),
      aspect:
        typeof config.camera.aspect === 'number'
          ? clampToRange(R.aspect, config.camera.aspect, R.aspect.min)
          : null,
    },
    lighting: {
      ambient: {
        ...config.lighting.ambient,
        intensity: clampToRange(
          R.ambientIntensity,
          config.lighting.ambient.intensity,
          d.lighting.ambient.intensity,
        ),
      },
      directional: {
        ...config.lighting.directional,
        intensity: clampToRange(
          R.directionalIntensity,
          config.lighting.directional.intensity,
          d.lighting.directional.intensity,
        ),
      },
    },
    model: {
      ...config.model,
      defaultSize: clampToRange(
        R.modelSize,
        config.model.defaultSize,
        d.model.defaultSize,
      ),
      position: {
        x: clampToRange(R.modelPosition, config.model.position.x, 0),
        y: clampToRange(R.modelPosition, config.model.position.y, 0),
        z: clampToRange(R.modelPosition, config.model.position.z, 0),
      },
    },
    animation: {
      ...config.animation,
      totalFrames: clampToRange(
        R.totalFrames,
        config.animation.totalFrames,
        d.animation.totalFrames,
      ),
      fps: clampToRange(R.fps, config.animation.fps, d.animation.fps),
    },
    output: {
      ...config.output,
      width: clampToRange(R.outputSize, config.output.width, d.output.width),
      height: clampToRange(R.outputSize, config.output.height, d.output.height),
      quality: clampToRange(
        R.gifQuality,
        config.output.quality,
        d.output.quality,
      ),
      transparentBackground:
        typeof config.output.transparentBackground === 'boolean'
          ? config.output.transparentBackground
          : d.output.transparentBackground,
    },
  };
};

const loadConfigFromLocalStorage = (): ConfigState => {
  if (typeof localStorage === 'undefined') return defaultConfig;
  try {
    const saved = localStorage.getItem('appConfig');
    if (!saved) return defaultConfig;
    const parsed: unknown = JSON.parse(saved);
    if (!isPlainRecord(parsed)) return defaultConfig;
    const migrated = migrateConfig(parsed);
    const colored = normalizeConfigColors(migrated as unknown as ConfigState);
    const merged = mergeWithDefaults(defaultConfig, colored) as ConfigState;
    return sanitizeNumbers(merged);
  } catch {
    return defaultConfig;
  }
};

const saveConfigToLocalStorage = (config: ConfigState) => {
  localStorage.setItem(
    'appConfig',
    JSON.stringify({ ...config, version: CONFIG_VERSION }),
  );
};

const saveConfig = (state: ConfigState) => {
  saveConfigToLocalStorage(state);
};

const configSlice = createSlice({
  name: 'config',
  initialState: loadConfigFromLocalStorage(),
  reducers: {
    updateConfig: (state, action: PayloadAction<Partial<ConfigState>>) => {
      const newState = { ...state, ...action.payload };
      saveConfig(sanitizeNumbers(newState));
    },
    resetConfig: (state) => {
      Object.assign(state, defaultConfig);
      saveConfig(state);
    },
    resetOption: (state, action: PayloadAction<{ path: string }>) => {
      const { path } = action.payload;
      const defaultValue = getNestedValue(defaultConfig, path);

      if (defaultValue !== undefined) {
        setNestedValue(state, path, defaultValue);
        saveConfig(state);
      }
    },
    updateCameraFov: (state, action: PayloadAction<number>) => {
      state.camera.fov = clampToRange(
        CONFIG_RANGES.fov,
        action.payload,
        state.camera.fov,
      );
      saveConfig(state);
    },
    updateCameraAspect: (state, action: PayloadAction<number | null>) => {
      state.camera.aspect =
        action.payload === null
          ? null
          : clampToRange(
              CONFIG_RANGES.aspect,
              action.payload,
              state.camera.aspect ?? CONFIG_RANGES.aspect.min,
            );
      saveConfig(state);
    },
    updateSceneBackground: (
      state,
      action: PayloadAction<ColorRepresentation>,
    ) => {
      state.scene.background = normalizeColor(
        action.payload,
        state.scene.background,
      );
      saveConfig(state);
    },
    updateAmbientLight: (state, action: PayloadAction<LightingUpdate>) => {
      if (action.payload.color !== undefined)
        state.lighting.ambient.color = normalizeColor(
          action.payload.color,
          state.lighting.ambient.color,
        );
      if (action.payload.intensity !== undefined)
        state.lighting.ambient.intensity = clampToRange(
          CONFIG_RANGES.ambientIntensity,
          action.payload.intensity,
          state.lighting.ambient.intensity,
        );
      saveConfig(state);
    },
    updateDirectionalLight: (state, action: PayloadAction<LightingUpdate>) => {
      const { color, intensity, position } = action.payload;
      if (color !== undefined)
        state.lighting.directional.color = normalizeColor(
          color,
          state.lighting.directional.color,
        );
      if (intensity !== undefined)
        state.lighting.directional.intensity = clampToRange(
          CONFIG_RANGES.directionalIntensity,
          intensity,
          state.lighting.directional.intensity,
        );
      if (position) {
        state.lighting.directional.position = {
          ...state.lighting.directional.position,
          ...position,
        };
      }
      saveConfig(state);
    },
    updateAnimation: (
      state,
      action: PayloadAction<Partial<customConfig['animation']>>,
    ) => {
      const next = { ...state.animation, ...action.payload };
      next.totalFrames = clampToRange(
        CONFIG_RANGES.totalFrames,
        next.totalFrames,
        state.animation.totalFrames,
      );
      next.fps = clampToRange(CONFIG_RANGES.fps, next.fps, state.animation.fps);
      state.animation = next;
      saveConfig(state);
    },
    updateModelPosition: (state, action: PayloadAction<Vector3Update>) => {
      const next = { ...state.model.position, ...action.payload };
      for (const axis of ['x', 'y', 'z'] as const) {
        next[axis] = clampToRange(
          CONFIG_RANGES.modelPosition,
          next[axis],
          state.model.position[axis],
        );
      }
      state.model.position = next;
      saveConfig(state);
    },
    updateModelSize: (state, action: PayloadAction<number>) => {
      state.model.defaultSize = clampToRange(
        CONFIG_RANGES.modelSize,
        action.payload,
        state.model.defaultSize,
      );
      saveConfig(state);
    },
    updateOutput: (
      state,
      action: PayloadAction<Partial<customConfig['output']>>,
    ) => {
      const next = { ...state.output, ...action.payload };
      next.width = clampToRange(
        CONFIG_RANGES.outputSize,
        next.width,
        state.output.width,
      );
      next.height = clampToRange(
        CONFIG_RANGES.outputSize,
        next.height,
        state.output.height,
      );
      next.quality = clampToRange(
        CONFIG_RANGES.gifQuality,
        next.quality,
        state.output.quality,
      );
      next.transparentBackground =
        typeof next.transparentBackground === 'boolean'
          ? next.transparentBackground
          : state.output.transparentBackground;
      state.output = next;
      saveConfig(state);
    },
    updateDebug: (state, action: PayloadAction<customConfig['debug']>) => {
      state.debug = action.payload;
      saveConfig(state);
    },
  },
});

export const {
  updateConfig,
  resetConfig,
  resetOption,
  updateCameraFov,
  updateCameraAspect,
  updateSceneBackground,
  updateAmbientLight,
  updateDirectionalLight,
  updateAnimation,
  updateModelPosition,
  updateModelSize,
  updateOutput,
  updateDebug,
} = configSlice.actions;

export const selectConfig = (state: RootState): ConfigState => state.config;
export const selectCamera = (state: RootState) => state.config.camera;
export const selectScene = (state: RootState) => state.config.scene;
export const selectLighting = (state: RootState) => state.config.lighting;
export const selectAnimation = (state: RootState) => state.config.animation;
export const selectModel = (state: RootState) => state.config.model;
export const selectOutput = (state: RootState) => state.config.output;
export const selectDebug = (state: RootState) => state.config.debug;

export default configSlice.reducer;

type NestedConfigRecord = Record<string, unknown>;

const getNestedValue = (obj: ConfigState, path: string): unknown => {
  const value = path.split('.').reduce<unknown>((acc, part) => {
    if (acc && typeof acc === 'object') {
      return (acc as NestedConfigRecord)[part];
    }
    return undefined;
  }, obj);

  if (value instanceof Color) {
    return value.clone();
  }

  if (
    value &&
    typeof value === 'object' &&
    'x' in value &&
    'y' in value &&
    'z' in value
  ) {
    return { ...value };
  }

  return value;
};

const setNestedValue = (
  obj: ConfigState,
  path: string,
  value: unknown,
): ConfigState => {
  const parts = path.split('.');
  const lastPart = parts.pop()!;
  const target = parts.reduce<NestedConfigRecord>(
    (acc, part) => {
      if (!(part in acc)) acc[part] = {};
      return acc[part] as NestedConfigRecord;
    },
    obj as unknown as NestedConfigRecord,
  );

  if (value instanceof Color) {
    target[lastPart] = value.clone();
  } else if (
    value &&
    typeof value === 'object' &&
    'x' in value &&
    'y' in value &&
    'z' in value
  ) {
    target[lastPart] = { ...value };
  } else {
    target[lastPart] = value;
  }

  return obj;
};
