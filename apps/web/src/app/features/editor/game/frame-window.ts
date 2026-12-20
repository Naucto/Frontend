/**
 * What a cover and a clip are stored at: the 5:4 of a disk's label at twice a 225×180 cut of the
 * game screen. Video encoders store colour once per 2×2 block of pixels: at twice its size each
 * game pixel fills whole blocks, where it would otherwise bleed its colour into its neighbours.
 */
export const FRAME_WIDTH = 450;
export const FRAME_HEIGHT = 360;

export interface PictureSize {
  width: number;
  height: number;
}

/** The part of a picture that is kept, in the picture's own pixels. */
export interface FrameWindow {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The largest 5:4 window the picture holds, in its middle. */
export function centredWindow(picture: PictureSize): FrameWindow {
  const wide = picture.width * FRAME_HEIGHT > picture.height * FRAME_WIDTH;
  const width = wide ? Math.round((picture.height * FRAME_WIDTH) / FRAME_HEIGHT) : picture.width;
  const height = wide ? picture.height : Math.round((picture.width * FRAME_HEIGHT) / FRAME_WIDTH);
  return {
    x: Math.floor((picture.width - width) / 2),
    y: Math.floor((picture.height - height) / 2),
    width,
    height,
  };
}

/** The window moved by whole pixels of the picture, and held inside it. */
export function movedWindow(
  window: FrameWindow,
  by: { x: number; y: number },
  picture: PictureSize,
): FrameWindow {
  return {
    ...window,
    x: Math.max(0, Math.min(picture.width - window.width, Math.round(window.x + by.x))),
    y: Math.max(0, Math.min(picture.height - window.height, Math.round(window.y + by.y))),
  };
}

/**
 * Whether the window is drawn without smoothing: when it scales to the frame by a whole number,
 * as a grab of the game does, every pixel becomes a hard block; any other scale is smoothed, or
 * a photo comes out jagged.
 */
export function drawsCrisp(window: FrameWindow): boolean {
  return Number.isInteger(FRAME_WIDTH / window.width);
}

/** The window cut out of a picture and drawn at the frame's size, as a PNG; null if it cannot. */
export async function cutFrame(
  picture: CanvasImageSource,
  window: FrameWindow,
): Promise<Blob | null> {
  const canvas = new OffscreenCanvas(FRAME_WIDTH, FRAME_HEIGHT);
  const context = canvas.getContext('2d');
  if (!context) {
    return null;
  }
  context.imageSmoothingEnabled = !drawsCrisp(window);
  context.drawImage(
    picture,
    window.x,
    window.y,
    window.width,
    window.height,
    0,
    0,
    FRAME_WIDTH,
    FRAME_HEIGHT,
  );
  return canvas.convertToBlob({ type: 'image/png' });
}
