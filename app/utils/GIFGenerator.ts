import { Color } from 'three';
import GIF from 'gif.js';
import workerUrl from 'gif.js/dist/gif.worker.js?url';
import type { customConfig } from '~/config/customConfig';
import { normalizeErrorReason } from '~/utils/normalizeErrorReason';
import { addGifFrames } from '~/utils/gifFrames';
import { releaseGifWorkers, type GifWorkerOwner } from '~/utils/gifWorkers';

type GIFEncoder = GifWorkerOwner &
  InstanceType<typeof GIF> & {
    activeWorkers?: Worker[];
    freeWorkers?: Worker[];
    on(
      event: 'error',
      listener: (error: unknown) => void,
    ): InstanceType<typeof GIF>;
  };

export class IMGGenerator {
  private img: GIFEncoder;
  private config: customConfig;

  constructor(config: customConfig) {
    this.config = config;
    this.img = new GIF({
      workers: 2,
      quality: config.output.quality,
      width: config.output.width,
      height: config.output.height,
      workerScript: workerUrl,
    }) as GIFEncoder;
  }

  /** Workers are terminated once this settles: finished, failed or aborted. */
  async createGIF(
    frames: string[],
    signal?: AbortSignal,
    onProgress?: (ratio: number) => void,
  ): Promise<Blob> {
    signal?.throwIfAborted();
    let onAbort: (() => void) | undefined;
    const encoded = new Promise<Blob>((resolve, reject) => {
      onAbort = () => reject(signal?.reason as Error);
      signal?.addEventListener('abort', onAbort, { once: true });

      if (this.config.debug === 'normal') {
        console.log('Starting GIF creation...');
      }

      this.img.on('finished', (blob: Blob) => {
        if (this.config.debug === 'normal') {
          console.log('GIF creation finished.');
        }
        resolve(blob);
      });

      if (onProgress) this.img.on('progress', onProgress);

      this.img.on('error', (error: unknown) => {
        console.error('Error during GIF creation:', error);
        reject(normalizeErrorReason(error, 'Unable to process ZIP'));
      });

      void addGifFrames(
        frames,
        (frame, index) =>
          new Promise<HTMLImageElement>((resolveImage, rejectImage) => {
            const img = new Image();
            img.onload = () => resolveImage(img);
            img.onerror = (err) => {
              console.error(`Error loading frame ${index + 1}:`, err);
              rejectImage(normalizeErrorReason(err, 'Unable to process ZIP'));
            };
            img.src = frame;
          }),
        (img) => {
          signal?.throwIfAborted();
          // GIF is opaque; composite each frame over the configured background.
          const flat = document.createElement('canvas');
          flat.width = this.config.output.width;
          flat.height = this.config.output.height;
          const ctx = flat.getContext('2d');
          if (!ctx) throw new Error('Failed to get canvas context');
          ctx.fillStyle = `#${new Color(this.config.scene.background).getHexString()}`;
          ctx.fillRect(0, 0, flat.width, flat.height);
          ctx.drawImage(img, 0, 0, flat.width, flat.height);
          this.img.addFrame(flat, {
            delay: 1000 / this.config.animation.fps,
            copy: true,
          });
        },
      )
        .then(() => {
          signal?.throwIfAborted();
          if (this.config.debug === 'normal') {
            console.log('All frames added, starting render...');
          }
          this.img.render();
          // gif.js only listens for messages: without this, a worker that
          // fails leaves the job waiting forever.
          const { activeWorkers = [], freeWorkers = [] } = this.img;
          for (const worker of [...activeWorkers, ...freeWorkers]) {
            worker.onerror = () => reject(new Error('GIF encoding failed'));
          }
        })
        .catch(reject);
    });
    try {
      return await encoded;
    } finally {
      if (onAbort) signal?.removeEventListener('abort', onAbort);
      releaseGifWorkers(this.img);
    }
  }

  async createPNG(frame: string): Promise<Blob> {
    return new Promise((resolve, reject) => {
      if (this.config.debug === 'normal') {
        console.log('Creating PNG...');
      }

      const img = new Image();
      img.src = frame;

      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');

        if (ctx) {
          canvas.width = img.width;
          canvas.height = img.height;
          ctx.drawImage(img, 0, 0);
          canvas.toBlob((blob) => {
            if (blob) {
              if (this.config.debug === 'normal') {
                console.log('PNG creation finished.');
              }
              resolve(blob);
            } else {
              reject(new Error('Failed to convert to PNG'));
            }
          }, 'image/png');
        } else {
          reject(new Error('Failed to get canvas context'));
        }
      };

      img.onerror = (err) => {
        console.error('Error creating PNG:', err);
        reject(normalizeErrorReason(err, 'Unable to process ZIP'));
      };
    });
  }
}
