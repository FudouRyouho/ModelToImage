import type { LoadingManager } from 'three';
import type { customConfig } from '~/config/customConfig';
import type { ModelInfo } from '../types/models';
import { IMGGenerator } from './GIFGenerator';
import type { GenerationProgress } from './generationProgress';
import type { CameraViewSnapshot, SceneManager } from './SceneManager';

export interface RenderModelJobResult {
  model: ModelInfo;
  gifUrl: string;
  pngUrl: string;
}

export interface RenderModelJobOptions {
  onProgress?: (progress: GenerationProgress) => void;
  view?: CameraViewSnapshot | null;
  /** Creates a fresh isolated manager; caller keeps package URLs alive until job settles. */
  createLoadingManager?: (this: void) => LoadingManager;
  /** Stops capture and encoding; model loading finishes and is then discarded. */
  signal?: AbortSignal;
}

/**
 * Renders and encodes one model using the caller-owned scene and config.
 * The caller retains ownership of scene disposal and returned object URL cleanup.
 */
export async function renderModelJob(
  model: ModelInfo,
  sceneManager: SceneManager,
  config: customConfig,
  {
    onProgress,
    signal,
    createLoadingManager,
    view,
  }: RenderModelJobOptions = {},
): Promise<RenderModelJobResult | null> {
  if (signal?.aborted) return null;

  try {
    onProgress?.({ phase: 'loading' });
    await sceneManager.loadModel(model, createLoadingManager);
    signal?.throwIfAborted();
    if (view) sceneManager.applyView(view);

    const frames = await sceneManager.captureFrames(signal, (done, total) =>
      onProgress?.({ phase: 'rendering', done, total }),
    );

    onProgress?.({ phase: 'encoding', ratio: 0 });
    const gifGenerator = new IMGGenerator(config);
    const gifBlob = await gifGenerator.createGIF(frames, signal, (ratio) =>
      onProgress?.({ phase: 'encoding', ratio }),
    );
    const pngBlob = await gifGenerator.createPNG(frames[0]!);

    signal?.throwIfAborted();

    onProgress?.({ phase: 'saving' });
    const gifUrl = URL.createObjectURL(gifBlob);
    const pngUrl = URL.createObjectURL(pngBlob);

    return { model, gifUrl, pngUrl };
  } catch (error) {
    if (signal?.aborted) return null;
    console.error(`Error processing model ${model.name}:`, error);
    throw error;
  }
}
