import { useEffect, useRef } from 'react';
import type { customConfig } from '~/config/customConfig';
import type { GenerationProgress } from '~/utils/generationProgress';
import type { PreviewSession } from '~/utils/previewSession';
import { SceneManager, type CameraViewSnapshot } from '~/utils/SceneManager';
import {
  renderModelJob,
  type RenderModelJobResult,
} from '~/utils/renderModelJob';

interface ModelProcessorProps {
  session: PreviewSession;
  config: customConfig;
  view: CameraViewSnapshot | null;
  onProgress: (progress: GenerationProgress) => void;
  onSettled: (result: RenderModelJobResult | null, error?: string) => void;
}

export function ModelProcessor({
  session,
  config,
  view,
  onProgress,
  onSettled,
}: ModelProcessorProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let result: RenderModelJobResult | null = null;
    const releaseResult = () => {
      if (!result) return;
      URL.revokeObjectURL(result.gifUrl);
      URL.revokeObjectURL(result.pngUrl);
      result = null;
    };
    const run = async () => {
      await Promise.resolve();
      if (signal.aborted || !session.isActive() || !canvas.current) return;
      const release = session.acquire();
      let scene: SceneManager | undefined;
      let failure: string | undefined;
      try {
        scene = new SceneManager(canvas.current, config, false);
        result = await renderModelJob(session.imported.model, scene, config, {
          createLoadingManager: session.imported.createLoadingManager,
          view,
          signal,
          onProgress: (progress) => {
            if (!signal.aborted && session.isActive()) onProgress(progress);
          },
        });
        if (signal.aborted || !session.isActive()) releaseResult();
      } catch (error) {
        failure =
          error instanceof Error ? error.message : 'Unable to process ZIP';
      } finally {
        scene?.dispose();
        release();
        if (!signal.aborted && session.isActive()) onSettled(result, failure);
      }
    };
    void run();
    return () => {
      controller.abort();
      releaseResult();
    };
  }, [session, config, view, onProgress, onSettled]);
  return (
    <canvas
      ref={canvas}
      width={config.output.width}
      height={config.output.height}
      hidden
      aria-label="Model render"
    />
  );
}
