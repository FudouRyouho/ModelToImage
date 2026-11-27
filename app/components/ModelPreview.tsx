import { useEffect, useImperativeHandle, useRef } from 'react';
import type { Ref } from 'react';
import type { customConfig } from '~/config/customConfig';
import {
  startPreviewConsumer,
  type PreviewSession,
} from '~/utils/previewSession';
import { SceneManager } from '~/utils/SceneManager';

export interface ModelPreviewHandle {
  zoomIn(): void;
  zoomOut(): void;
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
  const canvas = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<SceneManager | null>(null);
  const callbacks = useRef({ onError, onLoading, onReady });
  useEffect(() => {
    callbacks.current = { onError, onLoading, onReady };
  }, [onError, onLoading, onReady]);
  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => sceneRef.current?.zoom(0.8),
      zoomOut: () => sceneRef.current?.zoom(1.25),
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
          const manager = new SceneManager(element, config, true, true);
          return {
            manager,
            load: () =>
              manager.loadModel(
                session.imported.model,
                session.imported.createLoadingManager,
              ),
            dispose: () => manager.dispose(),
          };
        },
        {
          ready: ({ manager }) => {
            sceneRef.current = manager;
            observer = new ResizeObserver((entries) => {
              const entry = entries[0];
              if (!entry) return;
              const { width, height } = entry.contentRect;
              manager.resizePreview(Math.round(width), Math.round(height));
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
      cancel?.();
    };
  }, [session, config]);

  return (
    <canvas
      ref={canvas}
      tabIndex={0}
      aria-label="Interactive model preview"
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
  );
}
