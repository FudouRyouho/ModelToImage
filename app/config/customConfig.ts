import type { ColorRepresentation } from 'three';
// Bump when the persisted shape changes and add a migration in configSlince.
export const CONFIG_VERSION = 2;

export interface customConfig {
  version: number;
  camera: {
    fov: number;
    // null = auto (output width / output height); a number is an override.
    aspect: number | null;
  };
  scene: {
    background: ColorRepresentation;
    orbitControls: {
      enableRotate: boolean;
      enableZoom: boolean;
      enablePan: boolean;
      autoRotate: boolean;
      autoRotateSpeed: number;
      minDistance: number;
      maxDistance: number;
      minPolarAngle: number;
      maxPolarAngle: number;
      minAzimuthAngle: number;
      maxAzimuthAngle: number;
      dampingFactor: number;
      zoomSpeed: number;
      rotateSpeed: number;
      panSpeed: number;
    };
  };

  lighting: {
    ambient: {
      color: ColorRepresentation;
      intensity: number;
    };
    directional: {
      color: ColorRepresentation;
      intensity: number;
      position: { x: number; y: number; z: number };
    };
  };

  animation: {
    totalFrames: number;
    fps: number;
    rotationAxis: 'x' | 'y' | 'z';
    autoRotate: boolean;
  };

  model: {
    position: { x: number; y: number; z: number };
    defaultSize: number;
  };

  output: {
    width: number;
    height: number;
    quality: number;
    backgroundColor: number;
    // true keeps the final PNG transparent; the GIF is always opaque.
    transparentBackground: boolean;
  };
  debug: 'complete' | 'none' | 'normal';
}

export const defaultConfig: customConfig = {
  version: CONFIG_VERSION,
  camera: {
    fov: 75,
    aspect: null,
  },
  scene: {
    background: 0x112233,
    orbitControls: {
      enableRotate: true,
      enableZoom: true,
      enablePan: true,
      autoRotate: true,
      autoRotateSpeed: 2,
      minDistance: 2,
      maxDistance: 10,
      minPolarAngle: 0,
      maxPolarAngle: Math.PI,
      minAzimuthAngle: -Infinity,
      maxAzimuthAngle: Infinity,
      dampingFactor: 0.05,
      zoomSpeed: 1.0,
      rotateSpeed: 1.0,
      panSpeed: 1,
    },
  },
  lighting: {
    ambient: {
      color: 0xffffff,
      intensity: 1,
    },
    directional: {
      color: 0xffffff,
      intensity: 1,
      position: { x: 5, y: 5, z: 5 },
    },
  },
  animation: {
    totalFrames: 90,
    fps: 30,
    rotationAxis: 'y',
    autoRotate: false,
  },
  model: {
    position: { x: 0, y: 0, z: 0 },
    defaultSize: 1,
  },
  output: {
    width: 512,
    height: 512,
    quality: 10,
    backgroundColor: 0x000000,
    transparentBackground: false,
  },
  debug: 'none',
};
