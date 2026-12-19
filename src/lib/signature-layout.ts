export const MAX_SIGNATURES = 3;

// x and y describe the available travel, so the same placement can hug a
// page edge on both portrait and landscape pages without stretching the ink.
export type SignaturePosition = { x: number; y: number; size: number };
export type PdfSignature = {
  png: Uint8Array;
  placements: (SignaturePosition & { page: number })[];
};

export function signatureRect(
  { x, y, size }: SignaturePosition,
  pageWidth: number,
  pageHeight: number,
  ink: { width: number; height: number },
) {
  const ratio = (ink.height / ink.width) * (pageWidth / pageHeight);
  const width = Math.min(size, 1 / ratio);
  const height = Math.min(1, width * ratio);
  return { left: x * (1 - width), top: y * (1 - height), width, height };
}

export type SignatureCorner = 'nw' | 'ne' | 'sw' | 'se';

// Project the pointer movement onto the box diagonal in screen pixels.
// Keep the opposite corner fixed, even when the box reaches a page edge.
export function resizeSignature(
  box: ReturnType<typeof signatureRect>,
  corner: SignatureCorner,
  page: { width: number; height: number },
  dx: number,
  dy: number,
): SignaturePosition {
  const right = corner.endsWith('e');
  const bottom = corner.startsWith('s');
  const anchorX = right ? box.left : box.left + box.width;
  const anchorY = bottom ? box.top : box.top + box.height;
  const ratio = box.height / box.width;
  const slope = ratio * page.height / page.width;
  const delta = ((right ? dx : -dx) + (bottom ? dy : -dy) * slope) / (1 + slope * slope);
  const maxWidth = Math.min(0.9, right ? 1 - anchorX : anchorX, (bottom ? 1 - anchorY : anchorY) / ratio);
  const size = Math.min(maxWidth, Math.max(0.05, box.width + delta / page.width));
  const height = size * ratio;
  const left = right ? anchorX : anchorX - size;
  const top = bottom ? anchorY : anchorY - height;
  return {
    x: Math.max(0, Math.min(1, left / (1 - size))),
    y: height >= 1 ? 0 : Math.max(0, Math.min(1, top / (1 - height))),
    size,
  };
}
