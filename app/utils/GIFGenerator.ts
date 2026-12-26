import { Color } from 'three';
import workerUrl from 'gif.js/dist/gif.worker.js?url';
import type { customConfig } from '~/config/customConfig';
import { normalizeErrorReason } from '~/utils/normalizeErrorReason';
import { assembleGif, frameTask, type EncodedFrame } from './gifWorkerProtocol';

const WORKERS = 2;

/**
 * Encodes the GIF while the frames are captured, so raw pixels are held only
 * for the frames being encoded. The caller must call `dispose`.
 */
export function createGifEncoder(config: customConfig, signal?: AbortSignal) {
  const { width, height, quality } = config.output;
  const { totalFrames: total, fps } = config.animation;
  const background = `#${new Color(config.scene.background).getHexString()}`;

  // GIF is opaque: every frame is composited here over the background.
  const flat = document.createElement('canvas');
  flat.width = width;
  flat.height = height;
  const ctx = flat.getContext('2d');
  if (!ctx) throw new Error('Failed to get canvas context');

  const workers = Array.from({ length: WORKERS }, () => new Worker(workerUrl));
  const free = [...workers];
  const encoded: EncodedFrame[] = [];
  let sent = 0;
  let done = 0;
  let failure: Error | undefined;
  let wake: (() => void) | undefined;

  const terminate = () => workers.forEach((worker) => worker.terminate());
  const fail = (reason: Error) => {
    failure ??= reason;
    wake?.();
  };
  const onAbort = () => {
    terminate();
    fail(signal?.reason as Error);
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  for (const worker of workers) {
    worker.onmessage = ({ data }: MessageEvent<EncodedFrame>) => {
      encoded[data.index] = data;
      done++;
      free.push(worker);
      wake?.();
    };
    const broken = () => fail(new Error('GIF encoding failed'));
    worker.onerror = broken;
    worker.onmessageerror = broken;
  }

  /** Resolves once `ready` holds; rejects as soon as the encode fails. */
  const until = async (ready: () => boolean) => {
    for (;;) {
      signal?.throwIfAborted();
      if (failure) throw failure;
      if (ready()) return;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  };

  return {
    /** Reads the canvas before the first await, while it still holds the frame. */
    async add(source: HTMLCanvasElement): Promise<void> {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(source, 0, 0, width, height);
      const { data } = ctx.getImageData(0, 0, width, height);
      const index = sent++;
      await until(() => free.length > 0);
      free
        .shift()!
        .postMessage(
          frameTask(data, { index, total, width, height, fps, quality }),
          [data.buffer],
        );
    },

    /** Waits for the frames still being encoded and returns the file. */
    async finish(onProgress?: (ratio: number) => void): Promise<Blob> {
      // The worker ends the file with the last frame, so none may be missing.
      if (sent !== total) throw new Error('Missing frames to encode');
      await until(() => {
        onProgress?.(done / total);
        return done === total;
      });
      return new Blob(assembleGif(encoded), { type: 'image/gif' });
    },

    dispose(): void {
      signal?.removeEventListener('abort', onAbort);
      terminate();
    },
  };
}

export function createPNG(frame: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.src = frame;

    img.onload = () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Failed to get canvas context'));
        return;
      }
      canvas.width = img.width;
      canvas.height = img.height;
      ctx.drawImage(img, 0, 0);
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to convert to PNG'));
      }, 'image/png');
    };

    img.onerror = (err) => {
      console.error('Error creating PNG:', err);
      reject(normalizeErrorReason(err, 'Unable to process ZIP'));
    };
  });
}
