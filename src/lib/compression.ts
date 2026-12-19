import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import { unzlibSync, zlibSync } from 'fflate';
import { loadPdf } from './load.ts';

const name = PDFName.of;
const profiles = {
  recommended: { edge: 1800, quality: 0.76 },
  extreme: { edge: 1120, quality: 0.45 },
};

// Bound decompression even for PDFs containing highly compressed streams.
// fflate truncates at the supplied buffer size, so discard a full buffer.
function inflate(bytes: Uint8Array, limit: number) {
  const data = unzlibSync(bytes, { out: new Uint8Array(limit + 1) });
  return data.length <= limit ? data : undefined;
}

function pack(stream: PDFRawStream) {
  const { dict, contents } = stream;
  const filter = dict.get(name('Filter'));
  if (filter && filter !== name('FlateDecode')) return;
  if (dict.has(name('DecodeParms')) || dict.get(name('Subtype')) === name('XML')) return;
  if (contents.length < 64 || contents.length > 16 * 1024 * 1024) return;
  const bytes = filter ? inflate(contents, Math.min(16 * 1024 * 1024, contents.length * 64)) : contents;
  if (!bytes) return;
  const zipped = zlibSync(bytes, { level: 9 });
  if (zipped.length + (filter ? 0 : 24) >= contents.length) return;
  // A valid re-encoding must have the same zlib checksum.
  if (filter && !zipped.slice(-4).every((v, i) => v === contents[contents.length - 4 + i])) return;
  const result = dict.clone();
  result.set(name('Filter'), name('FlateDecode'));
  return PDFRawStream.of(result, zipped);
}

// Re-encode individual photos in place, retaining page content, fonts and links.
// Leave masks, custom colour spaces and unsupported encodings untouched.
async function photo(stream: PDFRawStream, profile: typeof profiles.recommended) {
  const { dict, contents } = stream;
  if (dict.get(name('Subtype')) !== name('Image') || contents.length < 2048) return;
  if (['SMask', 'Mask', 'ImageMask', 'Decode', 'DecodeParms'].some(key => dict.has(name(key)))) return;
  const color = dict.get(name('ColorSpace'));
  if (color !== name('DeviceRGB') && color !== name('DeviceGray')) return;
  const number = (key: string) => dict.lookupMaybe(name(key), PDFNumber)?.asNumber() ?? 0;
  const w = number('Width'), h = number('Height');
  if (!w || !h || w * h > 16_000_000 || number('BitsPerComponent') !== 8) return;
  const filter = dict.get(name('Filter'));
  let bitmap: ImageBitmap;
  if (filter === name('DCTDecode')) {
    bitmap = await createImageBitmap(new Blob([new Uint8Array(contents)], { type: 'image/jpeg' }), {
      imageOrientation: 'none',
    });
  } else if (!filter || filter === name('FlateDecode')) {
    const channels = color === name('DeviceRGB') ? 3 : 1;
    const length = w * h * channels;
    const raw = filter ? inflate(contents, length) : contents;
    if (raw?.length !== length) return;
    const pixels = new ImageData(w, h);
    for (let i = 0, j = 0; i < length; i += channels, j += 4) {
      pixels.data[j] = raw[i];
      pixels.data[j + 1] = raw[i + (channels === 3 ? 1 : 0)];
      pixels.data[j + 2] = raw[i + channels - 1];
      pixels.data[j + 3] = 255;
    }
    bitmap = await createImageBitmap(pixels);
  } else return;

  const canvas = document.createElement('canvas');
  try {
    if (bitmap.width !== w || bitmap.height !== h) return;
    const scale = Math.min(1, profile.edge / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const { jpg } = await import('./raster.ts');
    const bytes = await jpg(canvas, profile.quality);
    if (bytes.length >= contents.length || bytes[0] !== 255 || bytes[1] !== 216) return;
    const result = dict.clone();
    result.set(name('Width'), PDFNumber.of(canvas.width));
    result.set(name('Height'), PDFNumber.of(canvas.height));
    result.set(name('ColorSpace'), name('DeviceRGB'));
    result.set(name('Filter'), name('DCTDecode'));
    return PDFRawStream.of(result, bytes);
  } finally {
    bitmap.close?.();
    canvas.width = canvas.height = 0;
  }
}

export async function compressPdf(file: File, mode = 'less') {
  const doc = await loadPdf(file);
  const profile = mode === 'extreme' || mode === 'recommended' ? profiles[mode] : undefined;
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    try {
      const packed = pack(obj) ?? obj;
      const image = profile && typeof createImageBitmap === 'function'
        ? await photo(packed, profile).catch(() => undefined)
        : undefined;
      if (image || packed !== obj) doc.context.assign(ref, image ?? packed);
    } catch {
      // An unreadable optional stream can stay in its original encoding.
    }
  }
  const optimized = await doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false });
  const best = optimized.length < file.size ? optimized : new Uint8Array(await file.arrayBuffer());

  // Only Extreme can flatten pages. Avoid losing forms or interactive links,
  // and skip this extra pass when image optimization already saved at least 20%.
  if (mode === 'extreme' && best.length > file.size * 0.8 && best.length > doc.getPageCount() * 8192 &&
      !doc.catalog.has(name('AcroForm')) && !doc.getPages().some(page => page.node.Annots()?.size())) {
    // A browser may run out of canvas memory even when stream optimization succeeds.
    const flattened = await flatten(file, best.length).catch(() => undefined);
    if (flattened && flattened.length < best.length) return flattened;
  }
  return best;
}

async function flatten(file: File, limit: number) {
  const { openPdf, jpg } = await import('./raster.ts');
  const pdf = await openPdf(file);
  try {
    const flat = await PDFDocument.create();
    let total = 0;
    for (let i = 1; i <= pdf.count; i++) {
      const { canvas, width, height } = await pdf.render(i, profiles.extreme.edge);
      try {
        const bytes = await jpg(canvas, profiles.extreme.quality);
        total += bytes.length;
        if (total >= limit) return;
        const image = await flat.embedJpg(bytes);
        flat.addPage([width, height]).drawImage(image, { width, height });
      } finally {
        canvas.width = canvas.height = 0;
      }
    }
    return await flat.save();
  } finally {
    await pdf.close();
  }
}
