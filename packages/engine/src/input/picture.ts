/** A rectangle on the page, in CSS pixels. */
export type PageRect = Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>;

/**
 * Where a picture of `width`×`height` lands in a box that shows it under `object-fit: contain`: as
 * large as the box allows at the picture's own proportions, centred. The rest of the box is bars,
 * which belong to no pixel of the picture.
 */
export function pictureRect(box: PageRect, width: number, height: number): PageRect {
  const scale = Math.min(box.width / width, box.height / height);
  const drawnWidth = width * scale;
  const drawnHeight = height * scale;
  return {
    left: box.left + (box.width - drawnWidth) / 2,
    top: box.top + (box.height - drawnHeight) / 2,
    width: drawnWidth,
    height: drawnHeight,
  };
}
