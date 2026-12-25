import * as THREE from 'three';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import type { customConfig } from '~/config/customConfig';
import type { ModelInfo } from '../types/models';
import { resolveProjectionAspect } from '~/config/configRanges';
import { computeOutputGate } from '~/utils/outputGate';
import { buildModelRig } from '~/utils/modelRig';
import { applyClearState, resolveClearState } from '~/utils/sceneBackground';
import { frameAngle } from '~/utils/turntable';
import {
  applyViewerDefaults,
  clampToSphere,
  initialPose,
  targetBound,
  wheelZoomToCursor,
} from '~/utils/viewerControls';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export const PREVIEW_RENDERER_MESSAGE =
  'The WebGL preview could not start. Reload the page or check that hardware acceleration is enabled.';
export const RENDER_RENDERER_MESSAGE =
  'The WebGL renderer could not start, so the PNG and GIF were not generated. Reload the page or check that hardware acceleration is enabled.';

export class RendererCreationError extends Error {
  readonly target: 'preview' | 'render';

  constructor(cause: unknown, target: 'preview' | 'render') {
    super(
      target === 'preview' ? PREVIEW_RENDERER_MESSAGE : RENDER_RENDERER_MESSAGE,
      { cause },
    );
    this.name = 'RendererCreationError';
    this.target = target;
  }
}

/**
 * Camera distance that frames an object of size `maxDim` with margin. Uses the
 * narrower of the vertical and horizontal FOV, so portrait aspects (< 1) back
 * off instead of clipping; landscape and square match the vertical-only fit.
 */
export const fitDistance = (
  maxDim: number,
  vFovDeg: number,
  aspect: number,
): number => {
  const v = vFovDeg * (Math.PI / 180);
  const h = 2 * Math.atan(Math.tan(v / 2) * aspect);
  return Math.abs(maxDim / (2 * Math.tan(Math.min(v, h) / 2))) * 2;
};

/**
 * Fixed camera framing for the normalized 1-unit reference model, independent
 * of the model's native units and of Default Size / Model Position.
 */
export interface CameraViewSnapshot {
  readonly position: Readonly<{ x: number; y: number; z: number }>;
  readonly target: Readonly<{ x: number; y: number; z: number }>;
}

export interface RigBounds {
  /** Half-diagonal of the normalized model; defaults to a unit cube's. */
  radius?: number;
  defaultSize?: number;
  position?: { x: number; y: number; z: number };
}

export const referenceFraming = (
  fovDeg: number,
  aspect: number,
  { radius = Math.sqrt(3) / 2, defaultSize = 1, position }: RigBounds = {},
) => {
  const distance = fitDistance(1, fovDeg, aspect);
  // Keep the orbiting camera outside the rig's bounding sphere (centered on
  // Model Position, radius scaled by Default Size) so zoom never enters it.
  const offset = position ? Math.hypot(position.x, position.y, position.z) : 0;
  const minDistance = Math.max(
    0.25 * distance,
    1.05 * (offset + radius * defaultSize),
  );
  return {
    distance,
    near: distance / 100,
    far: distance + 100,
    minDistance,
    maxDistance: Math.max(6 * distance, 2 * minDistance),
  };
};

export class SceneManager {
  private scene: THREE.Scene;

  private camera: THREE.PerspectiveCamera;

  private renderer: THREE.WebGLRenderer;

  private controls: OrbitControls | null = null;

  private wheelZoom: ReturnType<typeof wheelZoomToCursor> | null = null;

  private currentObject: THREE.Object3D | null = null;

  private modelHolder: THREE.Group | null = null;

  private config: customConfig;

  private isDisposed: boolean = false;

  private rendererReleased: boolean = false;

  private containerSized = false;

  private viewport: { width: number; height: number } | null = null;

  // Set when an interactive model loaded before its container size was known;
  // the first resize re-fits once so the initial framing uses that aspect.
  private pendingFit = false;

  // Bounding radius of the normalized model once loaded (see referenceFraming).
  private modelRadius: number | undefined;

  constructor(
    canvas: HTMLCanvasElement,
    config: customConfig,
    isPreview: boolean,
    interactive = false,
  ) {
    this.config = config;
    this.scene = new THREE.Scene();
    this.camera = this.setupCamera();
    this.renderer = this.setupRenderer(canvas, isPreview, interactive);
    if (interactive) {
      // Registered before OrbitControls so it runs before its wheel listener.
      this.wheelZoom = wheelZoomToCursor(canvas);
      this.controls = new OrbitControls(this.camera, canvas);
      this.wheelZoom.attach(this.controls);
      const options = config.scene.orbitControls;
      this.controls.enableRotate = options.enableRotate;
      this.controls.enableZoom = options.enableZoom;
      applyViewerDefaults(this.controls);
      this.controls.zoomSpeed = options.zoomSpeed;
      this.controls.rotateSpeed = options.rotateSpeed;
      this.controls.minPolarAngle = options.minPolarAngle;
      this.controls.maxPolarAngle = options.maxPolarAngle;
      this.controls.minAzimuthAngle = options.minAzimuthAngle;
      this.controls.maxAzimuthAngle = options.maxAzimuthAngle;
    }
    this.fitCamera();

    this.setupLights();
    this.setupEnvironment();
  }

  resizePreview(width: number, height: number): void {
    if (
      this.isDisposed ||
      this.rendererReleased ||
      !this.controls ||
      width <= 0 ||
      height <= 0
    )
      return;
    this.renderer.setSize(width, height, false);
    this.viewport = { width, height };
    this.camera.aspect = width / height;
    this.applyPreviewProjection();
    this.containerSized = true;
    if (this.pendingFit) {
      this.pendingFit = false;
      this.fitCamera();
    }
  }

  snapshotView(): CameraViewSnapshot {
    const { x, y, z } = this.camera.position;
    const target = this.controls?.target ?? new THREE.Vector3();
    return {
      position: { x, y, z },
      target: { x: target.x, y: target.y, z: target.z },
    };
  }

  applyView(view: CameraViewSnapshot): void {
    this.camera.position.set(view.position.x, view.position.y, view.position.z);
    this.camera.lookAt(view.target.x, view.target.y, view.target.z);
    if (this.controls) {
      this.controls.target.set(view.target.x, view.target.y, view.target.z);
      this.refreshControls();
    }
  }

  updateControls(): void {
    if (this.controls && !this.isDisposed) {
      this.updateAndClamp();
    }
  }

  /** Damping follows prefers-reduced-motion; pending inertia is not replayed. */
  setDamping(enabled: boolean): void {
    if (this.controls) this.controls.enableDamping = enabled;
  }

  /**
   * Moves camera and target together by fractions of the view height
   * (+x camera-right, +y camera-up), keeping the view direction.
   */
  pan(x: number, y: number): void {
    if (!this.controls || !this.controls.enablePan || this.isDisposed) return;
    const distance = this.camera.position.distanceTo(this.controls.target);
    const height =
      2 * distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const delta = new THREE.Vector3(x, 0, 0)
      .applyQuaternion(this.camera.quaternion)
      .addScaledVector(
        new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion),
        y,
      )
      .multiplyScalar(height);
    this.camera.position.add(delta);
    this.controls.target.add(delta);
    this.updateAndClamp();
  }

  /**
   * Restores the fitted pose of the current model and preview aspect. Pending
   * damping inertia is flushed first so nothing moves after the reset.
   */
  resetView(): void {
    if (!this.controls || this.isDisposed) return;
    const damping = this.controls.enableDamping;
    this.controls.enableDamping = false;
    this.refreshControls();
    this.controls.enableDamping = damping;
    this.fitCamera();
  }

  orbit(horizontal: number, vertical: number): void {
    if (!this.controls || !this.controls.enableRotate || this.isDisposed)
      return;
    const offset = this.camera.position.clone().sub(this.controls.target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    spherical.theta = THREE.MathUtils.clamp(
      spherical.theta + horizontal,
      this.controls.minAzimuthAngle,
      this.controls.maxAzimuthAngle,
    );
    spherical.phi = THREE.MathUtils.clamp(
      spherical.phi + vertical,
      this.controls.minPolarAngle,
      this.controls.maxPolarAngle,
    );
    spherical.makeSafe();
    this.camera.position
      .copy(this.controls.target)
      .add(offset.setFromSpherical(spherical));
    this.updateAndClamp();
  }

  zoom(factor: number): void {
    if (!this.controls || !this.controls.enableZoom || this.isDisposed) return;
    const offset = this.camera.position.clone().sub(this.controls.target);
    const distance = THREE.MathUtils.clamp(
      offset.length() * factor,
      this.controls.minDistance,
      this.controls.maxDistance,
    );
    this.camera.position
      .copy(this.controls.target)
      .add(offset.setLength(distance));
    this.updateAndClamp();
  }

  render(): void {
    if (!this.isDisposed && !this.rendererReleased) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  async loadModel(
    modelInfo: ModelInfo,
    createLoadingManager: () => THREE.LoadingManager = () =>
      new THREE.LoadingManager(),
  ): Promise<void> {
    const loadingManager = createLoadingManager();
    if (this.isDisposed) {
      throw new Error('SceneManager has been disposed');
    }

    if (this.currentObject) {
      this.scene.remove(this.currentObject);
      this.currentObject.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          const mesh = child as THREE.Mesh<
            THREE.BufferGeometry,
            THREE.Material | THREE.Material[]
          >;
          if (mesh.geometry) mesh.geometry.dispose();
          if (mesh.material) {
            if (Array.isArray(mesh.material)) {
              mesh.material.forEach((material) => material.dispose());
            } else {
              mesh.material.dispose();
            }
          }
        }
      });
      this.currentObject = null;
      this.modelHolder = null;
    }

    // Hold the manager open across MTL preload and OBJ load so texture completion
    // (including errors) is part of loadModel, rather than racing frame capture.
    const previousLoad = loadingManager.onLoad;
    const previousError = loadingManager.onError;
    let resourceError: Error | undefined;
    const ready = new Promise<void>((resolve) => {
      loadingManager.onLoad = () => {
        previousLoad?.();
        resolve();
      };
    });
    loadingManager.onError = (url) => {
      resourceError = new Error(`Failed to load model resource: ${url}`);
      previousError?.(url);
    };
    const gate = 'model-load-gate';
    loadingManager.itemStart(gate);
    try {
      let object: THREE.Object3D;
      try {
        if (modelInfo.mtlPath) {
          const mtlLoader = new MTLLoader(loadingManager);
          const mtlDirectory = modelInfo.mtlPath.slice(
            0,
            modelInfo.mtlPath.lastIndexOf('/') + 1,
          );
          mtlLoader.setResourcePath(mtlDirectory);
          const materials = await mtlLoader.loadAsync(modelInfo.mtlPath);
          materials.preload();

          const objLoader = new OBJLoader(loadingManager);
          objLoader.setMaterials(materials);
          object = await objLoader.loadAsync(modelInfo.objPath);
        } else {
          const objLoader = new OBJLoader(loadingManager);
          object = await objLoader.loadAsync(modelInfo.objPath);
        }
      } finally {
        loadingManager.itemEnd(gate);
        await ready;
      }
      if (resourceError) throw resourceError;
      // OBJLoader accepts a file with nothing to draw and the preview stays blank.
      if (new THREE.Box3().setFromObject(object).isEmpty()) {
        throw new Error('The OBJ has no geometry to render');
      }
      this.prepareModel(object);
      const { root, holder, radius } = buildModelRig(object, this.config.model);
      this.modelHolder = holder;
      this.modelRadius = radius;
      this.fitCamera();
      this.pendingFit = !!this.controls && !this.containerSized;
      this.currentObject = root;
      this.scene.add(root);
    } catch (error) {
      console.error('Error loading model:', error);
      throw error;
    } finally {
      loadingManager.onLoad = previousLoad;
      loadingManager.onError = previousError;
    }
  }

  /**
   * Live preview turntable: rotates the rig root about one axis and leaves the
   * camera, the orbit controls and the holder untouched. Angle 0 is output
   * frame 0.
   */
  setTurntableAngle(angle: number, axis: 'x' | 'y' | 'z'): void {
    const root = this.currentObject;
    if (!root) return;
    root.rotation.set(0, 0, 0);
    root.rotation[axis] = angle;
  }

  /**
   * Renders the turntable, handing each frame to `sink` while the canvas holds
   * it, and returns the first one as a PNG data URL.
   */
  async captureFrames(
    sink: (canvas: HTMLCanvasElement) => Promise<void>,
    signal?: AbortSignal,
    onFrame?: (done: number, total: number) => void,
  ): Promise<string> {
    if (!this.currentObject || this.isDisposed || this.rendererReleased) {
      throw new Error('No model loaded or SceneManager has been disposed');
    }

    let firstFrame = '';
    const { totalFrames, rotationAxis } = this.config.animation;

    for (let i = 0; i < totalFrames; i++) {
      signal?.throwIfAborted();
      const rotation = frameAngle(i, totalFrames);

      switch (rotationAxis) {
        case 'x':
          this.currentObject.rotation.x = rotation;
          break;
        case 'y':
          this.currentObject.rotation.y = rotation;
          break;
        case 'z':
          this.currentObject.rotation.z = rotation;
          break;
      }

      this.renderer.render(this.scene, this.camera);
      // Both read the canvas before yielding, while it still holds this frame.
      if (i === 0) {
        firstFrame = this.renderer.domElement.toDataURL('image/png');
      }
      await sink(this.renderer.domElement);
      onFrame?.(i + 1, totalFrames);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    signal?.throwIfAborted();

    return firstFrame;
  }

  async captureFrame(): Promise<string> {
    if (!this.currentObject || this.isDisposed || this.rendererReleased) {
      throw new Error('No model loaded or SceneManager has been disposed');
    }

    this.renderer.render(this.scene, this.camera);
    const frame = this.renderer.domElement.toDataURL('image/png');

    await new Promise((resolve) => setTimeout(resolve, 0));

    return frame;
  }

  /**
   * Frees the WebGL context immediately while leaving model loading and the
   * rest of the scene intact; dispose() remains safe to call afterwards.
   */
  discard(): void {
    if (this.rendererReleased) return;
    this.rendererReleased = true;
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  dispose(): void {
    if (this.isDisposed) return;

    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        const mesh = object as THREE.Mesh<
          THREE.BufferGeometry,
          THREE.Material | THREE.Material[]
        >;
        if (mesh.geometry) mesh.geometry.dispose();
        if (mesh.material) {
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((material) => material.dispose());
          } else {
            mesh.material.dispose();
          }
        }
      }
    });

    this.wheelZoom?.dispose();
    this.controls?.dispose();
    this.discard();
    this.scene.clear();

    this.isDisposed = true;
  }

  updateConfig(newConfig: Partial<customConfig>): void {
    this.config = { ...this.config, ...newConfig };

    if (newConfig.camera || (newConfig.output && this.controls)) {
      this.updateCamera();
    }
    if (newConfig.lighting) {
      this.updateLights();
    }
    if (newConfig.model && this.modelHolder) {
      const { defaultSize, position } = newConfig.model;
      this.modelHolder.scale.setScalar(defaultSize);
      this.modelHolder.position.set(position.x, position.y, position.z);
    }
    if (this.controls && (newConfig.camera || newConfig.model)) {
      const framing = referenceFraming(
        this.config.camera.fov,
        this.camera.aspect,
        {
          ...this.config.model,
          radius: this.modelRadius,
        },
      );
      const distance = this.camera.position.distanceTo(this.controls.target);
      this.controls.minDistance = Math.min(distance, framing.minDistance);
      this.controls.maxDistance = Math.max(distance, framing.maxDistance);
    }
    if (newConfig.output && !this.controls) {
      this.updateRenderer();
    }
    if (
      (newConfig.scene || newConfig.output) &&
      !this.isDisposed &&
      !this.rendererReleased
    ) {
      applyClearState(this.renderer, resolveClearState(this.config));
    }
  }

  // OrbitControls update that also disarms the wheel-only cursor zoom.
  private refreshControls(): void {
    if (!this.controls) return;
    this.controls.update();
    this.controls.zoomToCursor = false;
  }

  // The orbit target stays within targetBound() of the model, so the model's
  // bounding sphere always overlaps the view at the current zoom; the camera
  // slides with the target to keep the view direction and distance.
  private updateAndClamp(): void {
    const controls = this.controls;
    if (!controls) return;
    this.refreshControls();
    const target = controls.target;
    const center = this.modelCenter();
    const bound = targetBound({
      center,
      radius: this.modelBoundingRadius(),
      distance: this.camera.position.distanceTo(target),
      fovDeg: this.camera.fov,
      aspect: this.camera.aspect,
    });
    const clamped = clampToSphere(target, bound, center);
    if (
      clamped.x === target.x &&
      clamped.y === target.y &&
      clamped.z === target.z
    )
      return;
    this.camera.position.add(
      new THREE.Vector3(
        clamped.x - target.x,
        clamped.y - target.y,
        clamped.z - target.z,
      ),
    );
    target.set(clamped.x, clamped.y, clamped.z);
    this.refreshControls();
  }

  // World position of the model (follows Model Position and the live turntable).
  private modelCenter(): THREE.Vector3 {
    if (this.modelHolder) {
      this.modelHolder.updateWorldMatrix(true, false);
      return this.modelHolder.getWorldPosition(new THREE.Vector3());
    }
    const { x, y, z } = this.config.model.position;
    return new THREE.Vector3(x, y, z);
  }

  private modelBoundingRadius(): number {
    return (
      (this.modelRadius ?? Math.sqrt(3) / 2) * this.config.model.defaultSize
    );
  }

  // The preview keeps the camera pose but widens its vertical FOV so the whole
  // output frame is visible ("contain"); the output keeps the configured FOV.
  private applyPreviewProjection(): void {
    const { fov } = this.config.camera;
    if (this.viewport) {
      this.camera.fov = computeOutputGate(
        this.viewport.width,
        this.viewport.height,
        fov,
        resolveProjectionAspect(this.config),
      ).previewFov;
    } else {
      this.camera.fov = fov;
    }
    this.camera.updateProjectionMatrix();
  }

  private setupCamera(): THREE.PerspectiveCamera {
    const { fov } = this.config.camera;
    // The final render uses the output ratio (or the override); an interactive
    // preview later re-sizes itself from its container in resizePreview().
    const camera = new THREE.PerspectiveCamera(
      fov,
      resolveProjectionAspect(this.config),
      0.1,
      1000,
    );
    // Placeholder pose; fitCamera() frames the reference model on construction.
    camera.position.set(0, 0, 5);
    camera.lookAt(new THREE.Vector3(0, 0, 0));
    return camera;
  }

  private setupRenderer(
    canvas: HTMLCanvasElement,
    isPreview?: boolean,
    interactive = false,
  ): THREE.WebGLRenderer {
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
      });
    } catch (cause) {
      throw new RendererCreationError(cause, isPreview ? 'preview' : 'render');
    }

    const { width, height } = this.config.output;
    renderer.setSize(width, height, !interactive);
    applyClearState(renderer, resolveClearState(this.config));

    //renderer.shadowMap.enabled = true;
    //renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    return renderer;
  }

  private setupLights(): void {
    const { ambient, directional } = this.config.lighting;

    const ambientLight = new THREE.AmbientLight(
      ambient.color,
      ambient.intensity,
    );
    this.scene.add(ambientLight);

    const dirLight = new THREE.DirectionalLight(
      directional.color,
      directional.intensity,
    );
    const { position } = directional;
    dirLight.position.set(position.x, position.y, position.z);

    //dirLight.castShadow = true;
    //dirLight.shadow.mapSize.width = 2048;
    //dirLight.shadow.mapSize.height = 2048;
    //dirLight.shadow.camera.near = 0.5;
    //dirLight.shadow.camera.far = 500;

    this.scene.add(dirLight);
  }

  private setupEnvironment(): void {
    // The background is the renderer clear color (see sceneBackground.ts), not
    // scene.background, so it can be transparent and updated incrementally.
    //if (this.config.scene?.fog) {
    //  this.scene.fog = new THREE.Fog(
    //    this.config.scene.fog.color,
    //    this.config.scene.fog.near,
    //    this.config.scene.fog.far
    //  );
    //}
  }

  private prepareModel(object: THREE.Object3D): void {
    if (this.config.debug === 'normal') {
      const box = new THREE.Box3().setFromObject(object);
      console.log('Model size:', box.getSize(new THREE.Vector3()));
      console.log('Model center:', box.getCenter(new THREE.Vector3()));
    }

    object.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        const mesh = child as THREE.Mesh<
          THREE.BufferGeometry,
          THREE.Material | THREE.Material[]
        >;
        // Keep assigning to the material object even for a material array, as before.
        (mesh.material as THREE.Material).side = THREE.DoubleSide;
        //child.castShadow = true;
        //child.receiveShadow = true;
      }
    });
  }

  // Fixed reference framing: the camera looks at the origin at a distance that
  // fits a 1-unit model, whatever the model's native size.
  private fitCamera(): void {
    const framing = referenceFraming(
      this.config.camera.fov,
      this.camera.aspect,
      { ...this.config.model, radius: this.modelRadius },
    );
    const pose = initialPose(framing.distance);
    const origin = new THREE.Vector3(
      pose.target.x,
      pose.target.y,
      pose.target.z,
    );
    this.camera.position.set(pose.position.x, pose.position.y, pose.position.z);
    this.camera.near = framing.near;
    this.camera.far = framing.far;
    this.camera.lookAt(origin);
    if (this.controls) {
      this.controls.minDistance = framing.minDistance;
      this.controls.maxDistance = framing.maxDistance;
      this.controls.target.copy(origin);
      this.refreshControls();
    }
    this.camera.updateProjectionMatrix();
  }

  private updateCamera(): void {
    // An interactive preview keeps the aspect of its container.
    if (this.controls) {
      this.applyPreviewProjection();
      return;
    }
    this.camera.fov = this.config.camera.fov;
    this.camera.aspect = resolveProjectionAspect(this.config);
    this.camera.updateProjectionMatrix();
  }

  private updateLights(): void {
    this.scene.children
      .filter((child) => child instanceof THREE.Light)
      .forEach((light) => this.scene.remove(light));

    this.setupLights();
  }

  private updateRenderer(): void {
    const { width, height } = this.config.output;
    this.renderer.setSize(width, height);
  }
}
