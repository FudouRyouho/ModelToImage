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
import { SceneManager, type CameraViewSnapshot } from '~/utils/SceneManager';

const APPROXIMATE_FRAME =
  'Approximate output frame for this extreme proportion';

export interface ModelPreviewHandle {
  zoomIn(): void;
  zoomOut(): void;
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
      zoomIn: () => sceneRef.current?.zoom(0.8),
      zoomOut: () => sceneRef.current?.zoom(1.25),
      snapshotView: () => sceneRef.current?.snapshotView() ?? null,
    }),
    [],
  );

  useEffect(() => {
    let active = true;
    let frame = 0;
    let cancel: (() => void) | undefined;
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
            const render = () => {
              if (!active || !session.isActive()) return;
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
        onKeyDown={(event) => {
          const directions: Record<string, [number, number]> = {
            ArrowLeft: [-0.1, 0],
            ArrowRight: [0.1, 0],
            ArrowUp: [0, -0.1],
            ArrowDown: [0, 0.1],
          };
          const direction = directions[event.key];
          if (direction) {
            event.preventDefault();
            sceneRef.current?.orbit(...direction);
          }
          if (event.key === '+' || event.key === '=') {
            event.preventDefault();
            sceneRef.current?.zoom(0.8);
          }
          if (event.key === '-') {
            event.preventDefault();
            sceneRef.current?.zoom(1.25);
          }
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
