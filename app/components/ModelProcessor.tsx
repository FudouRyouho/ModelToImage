import { useEffect, useRef } from 'react';
import type { customConfig } from '~/config/customConfig';
import type { PreviewSession } from '~/utils/previewSession';
import { SceneManager } from '~/utils/SceneManager';
import {
  renderModelJob,
  type RenderModelJobResult,
} from '~/utils/renderModelJob';

interface ModelProcessorProps {
  session: PreviewSession;
  config: customConfig;
  onProgress: (stage: string) => void;
  onSettled: (result: RenderModelJobResult | null, error?: string) => void;
}

export function ModelProcessor({
  session,
  config,
  onProgress,
  onSettled,
}: ModelProcessorProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let active = true;
    let result: RenderModelJobResult | null = null;
    const releaseResult = () => {
      if (!result) return;
      URL.revokeObjectURL(result.gifUrl);
      URL.revokeObjectURL(result.pngUrl);
      result = null;
    };
    const run = async () => {
      await Promise.resolve();
      if (!active || !session.isActive() || !canvas.current) return;
      const release = session.acquire();
      let scene: SceneManager | undefined;
      let failure: string | undefined;
      try {
        scene = new SceneManager(canvas.current, config, false);
        result = await renderModelJob(session.imported.model, scene, config, {
          createLoadingManager: session.imported.createLoadingManager,
          isActive: () => active && session.isActive(),
          onProgress: (stage) => {
            if (active && session.isActive()) onProgress(stage);
          },
        });
        if (!active || !session.isActive()) releaseResult();
      } catch (error) {
        failure =
          error instanceof Error ? error.message : 'Unable to process ZIP';
      } finally {
        scene?.dispose();
        release();
        if (active && session.isActive()) onSettled(result, failure);
      }
    };
    void run();
    return () => {
      active = false;
      releaseResult();
    };
  }, [session, config, onProgress, onSettled]);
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
