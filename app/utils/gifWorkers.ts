export interface GifWorkerOwner {
  /** gif.js keeps idle workers alive, even after a render has finished. */
  freeWorkers?: { terminate(): void }[];
  /** gif.js: terminates the workers that are encoding a frame. */
  abort(): void;
}

export function releaseGifWorkers(encoder: GifWorkerOwner): void {
  encoder.abort();
  encoder.freeWorkers?.splice(0).forEach((worker) => worker.terminate());
}
