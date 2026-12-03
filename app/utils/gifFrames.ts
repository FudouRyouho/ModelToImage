export async function addGifFrames<T>(
  frames: string[],
  load: (frame: string, index: number) => Promise<T>,
  add: (frame: T) => void,
): Promise<void> {
  if (frames.length === 0) throw new Error('No frames to encode');
  const loaded = await Promise.all(frames.map(load));
  loaded.forEach(add);
}
