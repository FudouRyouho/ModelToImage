/**
 * The message protocol of gif.js' worker, which encodes one frame per message.
 * gif.js does not document it, so the version is pinned and a test runs the
 * real worker against these two functions.
 */
export interface FrameSettings {
  index: number;
  total: number;
  width: number;
  height: number;
  fps: number;
  /** gif.js sampling interval: lower is better. */
  quality: number;
}

export interface EncodedFrame {
  index: number;
  data: Uint8Array<ArrayBuffer>[];
  /** Bytes used in the last page. */
  cursor: number;
  pageSize: number;
}

export function frameTask(
  data: Uint8ClampedArray,
  { index, total, width, height, fps, quality }: FrameSettings,
) {
  return {
    index,
    last: index === total - 1,
    delay: 1000 / fps,
    transparent: null,
    width,
    height,
    quality,
    dither: false,
    globalPalette: false,
    repeat: 0,
    canTransfer: true,
    data,
  };
}

/** The pieces of the file, given the replies in frame order. */
export function assembleGif(frames: EncodedFrame[]): Uint8Array<ArrayBuffer>[] {
  return frames.flatMap(({ data, cursor, pageSize }) =>
    data.map((page, i) =>
      page.subarray(0, i === data.length - 1 ? cursor : pageSize),
    ),
  );
}
