import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import type { Ref } from 'react';
import type { customConfig } from '~/config/customConfig';
import {
  startPreviewConsumer,
  type PreviewSession,
} from '~/utils/previewSession';
import { resolveProjectionAspect } from '~/config/configRanges';
import { computeOutputGate } from '~/utils/outputGate';
import {
  TurntableClock,
  frameAngle,
  usePrefersReducedMotion,
} from '~/utils/turntable';
import { SceneManager, type CameraViewSnapshot } from '~/utils/SceneManager';
import {
  VIEWER_SHORTCUTS_ID,
  ZOOM_IN_FACTOR,
  ZOOM_OUT_FACTOR,
  keyToViewerAction,
} from '~/utils/viewerControls';

const APPROXIMATE_FRAME =
  'Approximate output frame for this extreme proportion';

export interface ModelPreviewHandle {
  zoomIn(): void;
  zoomOut(): void;
  resetView(): void;
  snapshotView(): CameraViewSnapshot | null;
}

interface ModelPreviewProps {
  session: PreviewSession;
  config: customConfig;
  ref?: Ref<ModelPreviewHandle>;
  onError?: (error: unknown) => void;
  onLoading?: () => void;
  onReady?: () => void;
}

export function ModelPreview({
  session,
  config,
  ref,
  onError,
  onLoading,
  onReady,
}: ModelPreviewProps) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const hadFocus = useRef(false);
  const attachCanvas = useCallback((element: HTMLCanvasElement | null) => {
    canvas.current = element;
    // Runs just before React removes the replaced canvas from the DOM.
    return () => {
      hadFocus.current = !!element && document.activeElement === element;
    };
  }, []);
  // A discarded WebGL context requires a new canvas for a new session.
  const [surface, setSurface] = useState({ session, id: 0 });
  let surfaceId = surface.id;
  if (surface.session !== session) {
    surfaceId++;
    setSurface({ session, id: surfaceId });
  }
  const sceneRef = useRef<SceneManager | null>(null);
  const [viewport, setViewport] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const latestConfig = useRef(config);
  useEffect(() => {
    latestConfig.current = config;
    sceneRef.current?.updateConfig(config);
  }, [config]);
  const reducedMotion = useRef(false);
  const prefersReducedMotion = usePrefersReducedMotion();
  useEffect(() => {
    reducedMotion.current = prefersReducedMotion;
    // Inertia is motion the user did not ask for.
    sceneRef.current?.setDamping(!prefersReducedMotion);
  }, [prefersReducedMotion]);
  const callbacks = useRef({ onError, onLoading, onReady });
  useEffect(() => {
    // Restore focus only if the replaced canvas held it, never from a field.
    if (!hadFocus.current) return;
    hadFocus.current = false;
    canvas.current?.focus();
  }, [surfaceId]);
  useEffect(() => {
    callbacks.current = { onError, onLoading, onReady };
  }, [onError, onLoading, onReady]);
  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => sceneRef.current?.zoom(ZOOM_IN_FACTOR),
      zoomOut: () => sceneRef.current?.zoom(ZOOM_OUT_FACTOR),
      resetView: () => sceneRef.current?.resetView(),
      snapshotView: () => sceneRef.current?.snapshotView() ?? null,
    }),
    [],
  );

  useEffect(() => {
    let active = true;
    let frame = 0;
    let cancel: (() => void) | undefined;
    let stopTurntable: (() => void) | undefined;
    let observer: ResizeObserver | undefined;
    void Promise.resolve().then(() => {
      if (!active || !session.isActive() || !canvas.current) return;
      callbacks.current.onLoading?.();
      const element = canvas.current;
      cancel = startPreviewConsumer(
        session,
        () => {
          const initialConfig = latestConfig.current;
          const manager = new SceneManager(element, initialConfig, true, true);
          return {
            manager,
            initialConfig,
            load: () =>
              manager.loadModel(
                session.imported.model,
                session.imported.createLoadingManager,
              ),
            discard: () => manager.discard(),
            dispose: () => manager.dispose(),
          };
        },
        {
          ready: ({ manager, initialConfig }) => {
            if (latestConfig.current !== initialConfig) {
              manager.updateConfig(latestConfig.current);
            }
            manager.setDamping(!reducedMotion.current);
            sceneRef.current = manager;
            observer = new ResizeObserver((entries) => {
              const entry = entries[0];
              if (!entry) return;
              const { width, height } = entry.contentRect;
              manager.resizePreview(Math.round(width), Math.round(height));
              setViewport({
                width: Math.round(width),
                height: Math.round(height),
              });
            });
            observer.observe(element);
            callbacks.current.onReady?.();
            // Live turntable: only the rig root rotates, never the camera.
            const clock = new TurntableClock(performance.now());
            const interact = () => clock.interact(performance.now());
            const press = () => clock.press();
            const release = () => clock.release(performance.now());
            element.addEventListener('pointerdown', press);
            element.addEventListener('pointerup', release);
            element.addEventListener('pointercancel', release);
            element.addEventListener('wheel', interact, { passive: true });
            element.addEventListener('keydown', interact);
            stopTurntable = () => {
              element.removeEventListener('pointerdown', press);
              element.removeEventListener('pointerup', release);
              element.removeEventListener('pointercancel', release);
              element.removeEventListener('wheel', interact);
              element.removeEventListener('keydown', interact);
              manager.setTurntableAngle(0, 'y');
            };
            let spinning = false;
            const render = () => {
              if (!active || !session.isActive()) return;
              const { autoRotate, fps, totalFrames, rotationAxis } =
                latestConfig.current.animation;
              const now = performance.now();
              if (autoRotate && !reducedMotion.current) {
                spinning = true;
                const index = clock.tick(now, fps, totalFrames);
                manager.setTurntableAngle(
                  frameAngle(index, totalFrames),
                  rotationAxis,
                );
              } else {
                clock.reset(now);
                if (spinning) {
                  // Off again: back to angle 0, exactly output frame 0.
                  spinning = false;
                  manager.setTurntableAngle(0, rotationAxis);
                }
              }
              manager.updateControls();
              manager.render();
              frame = requestAnimationFrame(render);
            };
            render();
          },
          error: (error) => callbacks.current.onError?.(error),
        },
      );
    });
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      stopTurntable?.();
      observer?.disconnect();
      sceneRef.current = null;
      setViewport(null);
      cancel?.();
    };
  }, [session]);

  const output =
    viewport && viewport.width > 0 && viewport.height > 0
      ? computeOutputGate(
          viewport.width,
          viewport.height,
          config.camera.fov,
          resolveProjectionAspect(config),
        )
      : null;
  const gate = output?.gate;

  return (
    <>
      <canvas
        key={surfaceId}
        ref={attachCanvas}
        tabIndex={0}
        aria-label="Interactive model preview"
        data-transparent={
          config.output.transparentBackground ? 'true' : 'false'
        }
        aria-describedby={VIEWER_SHORTCUTS_ID}
        onContextMenu={(event) => event.preventDefault()}
        onDoubleClick={() => sceneRef.current?.resetView()}
        onKeyDown={(event) => {
          const action = keyToViewerAction(event);
          if (!action) return;
          event.preventDefault();
          const scene = sceneRef.current;
          if (!scene) return;
          if (action.type === 'orbit')
            scene.orbit(action.horizontal, action.vertical);
          else if (action.type === 'pan') scene.pan(action.x, action.y);
          else if (action.type === 'zoom') scene.zoom(action.factor);
          else scene.resetView();
        }}
      />
      {gate && (
        <>
          <div
            className="mti-output-gate"
            aria-hidden="true"
            data-output-gate=""
            data-exact={output?.exact ? 'true' : 'false'}
            title={output?.exact ? undefined : APPROXIMATE_FRAME}
            style={{
              left: `${gate.x * 100}%`,
              top: `${gate.y * 100}%`,
              width: `${gate.width * 100}%`,
              height: `${gate.height * 100}%`,
            }}
          >
            <div className="mti-output-gate__line" />
            <div className="mti-output-gate__inner" />
          </div>
          {!output?.exact && (
            <p className="mti-sr-only" role="note">
              {APPROXIMATE_FRAME}
            </p>
          )}
        </>
      )}
    </>
  );
}
