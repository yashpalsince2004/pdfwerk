export const MAX_SIGNATURES = 3;

// Within [0, 1], x and y describe the available travel. Beyond either end,
// the excess is a fraction of the signature itself, so resizing or copying to
// a different page shape preserves how much ink is cropped at each edge.
export type SignaturePosition = { x: number; y: number; size: number };
export type PdfSignature = {
  png: Uint8Array;
  placements: (SignaturePosition & { page: number })[];
};

const inside = (value: number) => Math.max(0, Math.min(1, value));

function offset(value: number, extent: number) {
  const edge = inside(value);
  return edge * (1 - extent) + (value - edge) * extent;
}

function axisPosition(start: number, extent: number) {
  const travel = 1 - extent;
  if (start < 0) return Math.max(-0.5, start / extent);
  if (start > travel) return Math.min(1.5, 1 + (start - travel) / extent);
  return travel ? start / travel : 0.5;
}

export function visibleSignatureFraction({ x, y }: Pick<SignaturePosition, 'x' | 'y'>) {
  const visible = (v: number) => Math.max(0, 1 - Math.abs(v - inside(v)));
  return visible(x) * visible(y);
}

export function signaturePosition(left: number, top: number, width: number, height: number) {
  const x = axisPosition(left, width);
  const y = axisPosition(top, height);
  if (visibleSignatureFraction({ x, y }) >= 0.5) return { x, y };

  // At a corner, scale both overhangs together until half the box is visible.
  // Solve (1 - |dx| / scale) * (1 - |dy| / scale) = 0.5.
  const dx = x - inside(x);
  const dy = y - inside(y);
  const scale = Math.abs(dx) + Math.abs(dy) + Math.hypot(dx, dy);
  return { x: inside(x) + dx / scale, y: inside(y) + dy / scale };
}

export function signatureRect(
  { x, y, size }: SignaturePosition,
  pageWidth: number,
  pageHeight: number,
  ink: { width: number; height: number },
) {
  const ratio = (ink.height / ink.width) * (pageWidth / pageHeight);
  const width = Math.min(size, 1 / ratio);
  const height = Math.min(1, width * ratio);
  return { left: offset(x, width), top: offset(y, height), width, height };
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
  const maxWidth = Math.min(0.9, 1 / ratio,
    Math.max(box.width, right ? 1 - anchorX : anchorX),
    Math.max(box.height, bottom ? 1 - anchorY : anchorY) / ratio);
  const size = Math.min(maxWidth, Math.max(0.05, box.width + delta / page.width));
  const height = size * ratio;
  const left = right ? anchorX : anchorX - size;
  const top = bottom ? anchorY : anchorY - height;
  return { ...signaturePosition(left, top, size, Math.min(1, height)), size };
}
