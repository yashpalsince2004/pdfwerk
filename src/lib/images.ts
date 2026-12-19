import {
  concatTransformationMatrix,
  popGraphicsState,
  pushGraphicsState,
  type PDFDocument,
} from 'pdf-lib';
import { imageType } from './files.ts';
import { resolveWatermarkFont } from './fonts.ts';

// Read IFD0 inside APP1 only. Reset orientation in the private buffer to avoid
// double rotation by readers that apply EXIF to embedded JPEG streams.
export function takeOrientation(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let p = 2; p + 4 <= bytes.length && bytes[p] === 255;) {
    const marker = bytes[p + 1];
    if (marker === 0xda || marker === 0xd9) break;
    const length = view.getUint16(p + 2);
    const end = p + 2 + length;
    if (length < 2 || end > bytes.length) break;
    if (
      marker === 0xe1 &&
      length >= 16 &&
      view.getUint32(p + 4) === 0x45786966 &&
      view.getUint16(p + 8) === 0
    ) {
      const tiff = p + 10;
      const endian = view.getUint16(tiff);
      const le = endian === 0x4949;
      if ((le || endian === 0x4d4d) && view.getUint16(tiff + 2, le) === 42) {
        const offset = view.getUint32(tiff + 4, le);
        const dir = tiff + offset;
        if (offset >= 8 && dir + 2 <= end) {
          const count = view.getUint16(dir, le);
          for (let n = 0, entry = dir + 2; n < count && entry + 12 <= end; n++, entry += 12) {
            if (
              view.getUint16(entry, le) !== 274 ||
              view.getUint16(entry + 2, le) !== 3 ||
              view.getUint32(entry + 4, le) !== 1
            )
              continue;
            const value = view.getUint16(entry + 8, le);
            if (value >= 1 && value <= 8) {
              view.setUint16(entry + 8, 1, le);
              return value;
            }
          }
        }
      }
    }
    p = end;
  }
  return 1;
}

export async function addImage(pdf: PDFDocument, file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const jpeg = imageType(bytes) === 'jpg';
  const orientation = jpeg ? takeOrientation(bytes) : 1;
  const image = jpeg ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes);
  const { width: w, height: h } = image.scale(Math.min(1, 1440 / Math.max(image.width, image.height)));
  const page = pdf.addPage(orientation >= 5 ? [h, w] : [w, h]);
  // PDF coordinates start in the bottom left. Preserve the JPEG stream losslessly.
  const transforms: [number, number, number, number, number, number][] = [
    [1, 0, 0, 1, 0, 0],
    [-1, 0, 0, 1, w, 0],
    [-1, 0, 0, -1, w, h],
    [1, 0, 0, -1, 0, h],
    [0, -1, -1, 0, h, w],
    [0, -1, 1, 0, 0, w],
    [0, 1, 1, 0, 0, 0],
    [0, 1, -1, 0, h, 0],
  ];
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...transforms[orientation - 1]));
  page.drawImage(image, { width: w, height: h });
  page.pushOperators(popGraphicsState());
}

// A system font fallback handles emoji and scripts outside Helvetica's encoding.
export async function watermarkImage(
  pdf: PDFDocument,
  text: string,
  style: { font?: string; bold?: boolean; italic?: boolean; underline?: boolean; color?: string } = {},
) {
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    const family = resolveWatermarkFont(style.font).css;
    const font = `${style.italic ? 'italic ' : ''}${style.bold ? 'bold ' : ''}128px ${family}`;
    ctx.font = font;
    const bounds = ctx.measureText(text);
    const width = Math.ceil(bounds.width + 64);
    const scale = Math.min(1, 4096 / width);
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(224 * scale);
    ctx.scale(scale, scale);
    ctx.font = font;
    ctx.fillStyle = style.color || '#000000';
    ctx.textAlign = 'center';
    ctx.fillText(text, width / 2, 154);
    if (style.underline) {
      ctx.fillRect((width - bounds.width) / 2, 168, bounds.width, 9);
    }
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(Error())), 'image/png'),
    );
    return await pdf.embedPng(await blob.arrayBuffer());
  } catch {
    throw Error('watermarkChars');
  }
}
