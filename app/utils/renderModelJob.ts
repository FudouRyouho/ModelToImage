import type { LoadingManager } from 'three';
import type { customConfig } from '~/config/customConfig';
import type { ModelInfo } from '../types/models';
import { IMGGenerator } from './GIFGenerator';
import type { CameraViewSnapshot, SceneManager } from './SceneManager';

export type RenderModelJobStage =
  'generating' | 'loading' | 'rendering' | 'saving';

export interface RenderModelJobResult {
  model: ModelInfo;
  gifUrl: string;
  pngUrl: string;
}

export interface RenderModelJobOptions {
  onProgress?: (stage: RenderModelJobStage) => void;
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
    onProgress?.('loading');
    await sceneManager.loadModel(model, createLoadingManager);
    signal?.throwIfAborted();
    if (view) sceneManager.applyView(view);

    onProgress?.('rendering');
    const frames = await sceneManager.captureFrames(signal);

    onProgress?.('generating');
    const gifGenerator = new IMGGenerator(config);
    const gifBlob = await gifGenerator.createGIF(frames, signal);
    const pngBlob = await gifGenerator.createPNG(frames[0]!);

    signal?.throwIfAborted();

    onProgress?.('saving');
    const gifUrl = URL.createObjectURL(gifBlob);
    const pngUrl = URL.createObjectURL(pngBlob);

    return { model, gifUrl, pngUrl };
  } catch (error) {
    if (signal?.aborted) return null;
    console.error(`Error processing model ${model.name}:`, error);
    throw error;
  }
}
