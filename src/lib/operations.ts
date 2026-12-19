import {
  PDFArray,
  PDFDocument,
  PDFName,
  StandardFonts,
  clip,
  degrees,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  type PDFPage,
} from 'pdf-lib';
import { checkPage, imageType, parsePageNumbers, validateUpload } from './files.ts';
import { resolveWatermarkFont } from './fonts.ts';
import { resolveNupLayout, nupSlotCoord, type NupOptions } from './nup-layout.ts';
import { loadPdf } from './load.ts';
import { addImage, watermarkImage } from './images.ts';
import { zipSync } from 'fflate';
import { protectPdf } from './protect.ts';
import { compressPdf } from './compression.ts';
import { MAX_SIGNATURES, signatureRect, visibleSignatureFraction, type PdfSignature } from './signature-layout.ts';

export type SplitRange = { from: number; to: number };
export type CropRect = { x: number; y: number; width: number; height: number };
export type ResizeSize = { width: number; height: number };
export type WatermarkOptions = {
  kind?: 'text' | 'image';
  text?: string;
  font?: string;
  size?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  image?: Uint8Array;
  position?: number;
  mosaic?: boolean;
  opacity?: number;
  rotation?: number;
  fromPage?: number;
  toPage?: number;
  layer?: 'over' | 'under';
};
export type Settings = {
  password?: string;
  pages?: string;
  ranges?: SplitRange[];
  mergeRanges?: boolean;
  rotation?: number;
  perSheet?: number;
  nup?: NupOptions;
  crops?: CropRect[];
  resize?: ResizeSize;
  mode?: string;
  language?: string;
  progress?: (page: number) => void;
  text?: string;
  stamp?: { page: number; left: number; top: number; width: number; height: number; png: Uint8Array };
  signatures?: PdfSignature[];
  watermark?: WatermarkOptions;
};

export function pageIndices(input: string, count: number) {
  const pages = parsePageNumbers(input, count);
  if (!pages.length) throw Error('pages');
  return pages.map(page => page - 1);
}

async function append(out: PDFDocument, src: PDFDocument, indices = src.getPageIndices()) {
  const pages = await out.copyPages(src, indices);
  for (const page of pages) out.addPage(page);
}

const FONT_MAP: Record<string, [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  helvetica: [
    StandardFonts.Helvetica,
    StandardFonts.HelveticaBold,
    StandardFonts.HelveticaOblique,
    StandardFonts.HelveticaBoldOblique,
  ],
  times: [
    StandardFonts.TimesRoman,
    StandardFonts.TimesRomanBold,
    StandardFonts.TimesRomanItalic,
    StandardFonts.TimesRomanBoldItalic,
  ],
  courier: [
    StandardFonts.Courier,
    StandardFonts.CourierBold,
    StandardFonts.CourierOblique,
    StandardFonts.CourierBoldOblique,
  ],
};

function parseHexColor(hex?: string) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex?.trim() ?? '');
  if (!m) return rgb(0, 0, 0);
  const n = parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function watermarkCenters(
  width: number,
  height: number,
  bw: number,
  bh: number,
  rad: number,
  position: number,
  mosaic: boolean,
): [number, number][] {
  const fracs = [0.18, 0.5, 0.82];
  if (mosaic) {
    return [0.82, 0.5, 0.18].flatMap((fy) => fracs.map((fx): [number, number] => [fx * width, fy * height]));
  }
  const pos = Math.min(8, Math.max(0, Math.trunc(position)));
  const col = pos % 3;
  const row = Math.floor(pos / 3);
  const spanW = Math.abs(bw * Math.cos(rad)) + Math.abs(bh * Math.sin(rad));
  const spanH = Math.abs(bw * Math.sin(rad)) + Math.abs(bh * Math.cos(rad));
  const pad = Math.min(width, height) * 0.05;
  let cx = fracs[col] * width;
  let cy = [0.82, 0.5, 0.18][row] * height;
  if (col === 0) cx = Math.max(cx, Math.min(width / 2, pad + spanW / 2));
  if (col === 2) cx = Math.min(cx, Math.max(width / 2, width - pad - spanW / 2));
  if (row === 0) cy = Math.min(cy, Math.max(height / 2, height - pad - spanH / 2));
  if (row === 2) cy = Math.max(cy, Math.min(height / 2, pad + spanH / 2));
  return [[cx, cy]];
}

async function applyWatermark(out: PDFDocument, wm: WatermarkOptions) {
  const total = out.getPageCount();
  const from = wm.fromPage ?? 1;
  const to = wm.toPage ?? total;
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to > total || to < from) {
    throw Error('pages');
  }
  const mosaic = Boolean(wm.mosaic);
  const position = wm.position ?? 4;
  const opacity = Math.min(1, Math.max(0.05, wm.opacity ?? 0.23));
  const ccwDeg = -(wm.rotation ?? 0);
  const rad = (ccwDeg * Math.PI) / 180;
  const color = parseHexColor(wm.color);
  const under = wm.layer === 'under';

  let embeddedImg = null;
  let font = null;
  let label = '';
  if (wm.kind === 'image') {
    if (!wm.image?.length) throw Error('wmImage');
    const kind = imageType(wm.image);
    embeddedImg = kind === 'jpg' ? await out.embedJpg(wm.image) : await out.embedPng(wm.image);
  } else {
    label = wm.text?.trim().normalize('NFC') ?? '';
    if (!label) throw Error('text');
    const spec = resolveWatermarkFont(wm.font);
    if (spec.standard) {
      const family = FONT_MAP[spec.standard];
      font = await out.embedFont(family[(wm.bold ? 1 : 0) + (wm.italic ? 2 : 0)]);
      const supported = new Set(font.getCharacterSet());
      if ([...label].some((c) => !supported.has(c.codePointAt(0)!))) font = null;
    }
    if (!font) {
      embeddedImg = await watermarkImage(out, label, {
        font: wm.font,
        bold: wm.bold,
        italic: wm.italic,
        underline: wm.underline,
        color: wm.color,
      });
    }
  }

  for (let i = from - 1; i < to; i++) {
    const page = out.getPage(i);
    page.node.normalize();
    const existing = page.node.Contents();
    const beforeLen = existing instanceof PDFArray ? existing.size() : 0;
    const view = display(page);

    if (embeddedImg) {
      const isTextFallback = wm.kind !== 'image';
      const targetH = wm.size ? wm.size * (mosaic ? 0.7 : 1) * (224 / 128) : 92;
      const maxW = view.width * (mosaic ? (isTextFallback ? 0.28 : 0.22) : isTextFallback ? 0.88 : 0.35);
      const maxH = isTextFallback
        ? Math.min(targetH, view.height * (mosaic ? 0.22 : 0.35))
        : view.height * (mosaic ? 0.22 : 0.35);
      const { width: bw, height: bh } = embeddedImg.scaleToFit(maxW, maxH);
      const dx = (bw / 2) * Math.cos(rad) - (bh / 2) * Math.sin(rad);
      const dy = (bw / 2) * Math.sin(rad) + (bh / 2) * Math.cos(rad);
      for (const [cx, cy] of watermarkCenters(view.width, view.height, bw, bh, rad, position, mosaic)) {
        const pos = view.position(cx - dx, cy - dy);
        page.drawImage(embeddedImg, {
          x: pos.x,
          y: pos.y,
          rotate: degrees(pos.rotate.angle + ccwDeg),
          width: bw,
          height: bh,
          opacity,
        });
      }
    } else if (font) {
      const baseSize = wm.size
        ? wm.size * (mosaic ? 0.7 : 1)
        : Math.min(52, view.height * 0.15);
      const maxWidth = view.width * (mosaic ? 0.28 : 0.88);
      const size = Math.max(4, Math.min(baseSize, maxWidth / font.widthOfTextAtSize(label, 1)));
      const bw = font.widthOfTextAtSize(label, size);
      const bh = font.heightAtSize(size, { descender: false });
      const dx = (bw / 2) * Math.cos(rad) - (bh / 2) * Math.sin(rad);
      const dy = (bw / 2) * Math.sin(rad) + (bh / 2) * Math.cos(rad);
      for (const [cx, cy] of watermarkCenters(view.width, view.height, bw, bh, rad, position, mosaic)) {
        const u = cx - dx;
        const v = cy - dy;
        const pos = view.position(u, v);
        page.drawText(label, {
          x: pos.x,
          y: pos.y,
          rotate: degrees(pos.rotate.angle + ccwDeg),
          size,
          font,
          color,
          opacity,
        });
        if (wm.underline) {
          const ly = -size * 0.14;
          const s = view.position(u - ly * Math.sin(rad), v + ly * Math.cos(rad));
          const e = view.position(u + bw * Math.cos(rad) - ly * Math.sin(rad), v + bw * Math.sin(rad) + ly * Math.cos(rad));
          page.drawLine({
            start: { x: s.x, y: s.y },
            end: { x: e.x, y: e.y },
            thickness: Math.max(1, size * 0.07),
            color,
            opacity,
          });
        }
      }
    }

    if (under && beforeLen > 0) {
      const after = page.node.Contents();
      if (after instanceof PDFArray && after.size() > beforeLen) {
        const added = [];
        for (let k = beforeLen; k < after.size(); k++) added.push(after.get(k));
        for (let k = after.size() - 1; k >= beforeLen; k--) after.remove(k);
        for (let k = 0; k < added.length; k++) after.insert(k, added[k]);
      }
    }
  }
}
// A visible page can be cropped and rotated. Transform display coordinates to PDF space.
export function display(page: PDFPage) {
  const { x, y, width: w, height: h } = page.getCropBox();
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  return {
    width: angle % 180 ? h : w,
    height: angle % 180 ? w : h,
    position(u: number, v: number) {
      const [px, py] =
        angle === 90 ? [w - v, u] : angle === 180 ? [w - u, h - v] : angle === 270 ? [v, h - u] : [u, v];
      return { x: x + px, y: y + py, rotate: degrees(angle) };
    },
  };
}

export async function processFiles(id: string, files: File[], options: Settings = {}) {
  if (!files.length) throw Error('empty');
  for (const input of files) await validateUpload(input, id === 'fromjpg');
  const file = files[0];
  if (id === 'protect') {
    if (files.length !== 1) throw Error('single');
    return { data: await protectPdf(file, options.password), ext: 'pdf' };
  }
  if (id === 'compress') {
    return { data: await compressPdf(file, options.mode === 'scan' ? 'extreme' : options.mode), ext: 'pdf' };
  }
  const parts: Record<string, Uint8Array> = {};
  const archive = () => ({ data: zipSync(parts, { level: 0 }), ext: 'zip' });
  let out = await PDFDocument.create();
  if (id === 'repair') {
    try {
      const damaged = await loadPdf(file);
      const count = damaged.getPageCount();
      if (!count || count !== damaged.getPages().length) throw Error('repair');
      // Rewrite the cross-reference table and trailer without rasterizing pages.
      const data = await damaged.save({
        useObjectStreams: false,
        addDefaultPage: false,
        updateFieldAppearances: false,
      });
      const verified = await PDFDocument.load(data, { throwOnInvalidObject: true });
      if (verified.getPages().length !== count) throw Error('repair');
      return { data, ext: 'pdf' };
    } catch (error) {
      if (error instanceof Error && ['noPages', 'encrypted'].includes(error.message)) throw error;
      throw Error('repair');
    }
  } else if (id === 'ocr') {
    const { recognize } = await import('./ocr.ts');
    return { data: await recognize(file, options.language || 'deu', options.progress), ext: 'pdf' };
  } else if (id === 'merge') {
    if (files.length < 2) throw Error('merge');
    for (const f of files) await append(out, await loadPdf(f));
  } else if (id === 'nup') {
    const doc = await loadPdf(file);
    const count = doc.getPageCount();
    if (!count) throw Error('noPages');
    const nupInput: NupOptions = { ...options.nup };
    if (
      nupInput.perSheet === undefined &&
      nupInput.cols === undefined &&
      nupInput.rows === undefined
    ) {
      nupInput.perSheet = options.perSheet ?? 2;
    }
    const { cols, rows, perSheet, sheetW, sheetH, margin, gap, cellW, cellH, fillOrder, border } =
      resolveNupLayout(nupInput);
    for (const page of doc.getPages()) {
      if (!page.node.Contents()) {
        page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream('')));
      }
    }
    const pages = await out.embedPages(doc.getPages());
    // shortcut: source page /Rotate is not baked into the embedded sheet, upgrade if rotated pages matter
    for (let start = 0; start < count; start += perSheet) {
      const sheet = out.addPage([sheetW, sheetH]);
      for (let slot = 0; slot < perSheet && start + slot < count; slot++) {
        const embedded = pages[start + slot];
        const scale = Math.min(cellW / embedded.width, cellH / embedded.height);
        const width = embedded.width * scale;
        const height = embedded.height * scale;
        const [col, row] = nupSlotCoord(slot, cols, rows, fillOrder);
        const x = margin + col * (cellW + gap) + (cellW - width) / 2;
        const y = sheetH - margin - (row + 1) * cellH - row * gap + (cellH - height) / 2;
        sheet.drawPage(embedded, { x, y, width, height });
        if (border) {
          sheet.drawRectangle({
            x,
            y,
            width,
            height,
            borderWidth: 0.75,
            borderColor: rgb(0.65, 0.65, 0.7),
          });
        }
      }
    }
  } else if (id === 'fromjpg') {
    for (const f of files) await addImage(out, f);
  } else if (id === 'tojpg') {
    const { renderPages, jpg } = await import('./raster.ts');
    await renderPages(file, null, 2400, async (canvas, i) => {
      parts['page-' + String(i).padStart(3, '0') + '.jpg'] = await jpg(canvas, 0.92);
    });
    return Object.keys(parts).length === 1 ? { data: Object.values(parts)[0], ext: 'jpg' } : archive();
  } else if (id === 'toword' || id === 'topowerpoint' || id === 'toexcel' || id === 'topdfa') {
    const convert = await import('./pdf-convert.ts');
    if (id === 'toword') return await convert.pdfToWord(file);
    if (id === 'topowerpoint') return await convert.pdfToPowerPoint(file);
    if (id === 'toexcel') return await convert.pdfToExcel(file);
    return await convert.pdfToPdfa(file);
  } else {
    const doc = await loadPdf(file);
    if (id === 'split') {
      const count = doc.getPageCount();
      if (!count) throw Error('noPages');
      let groups: number[][];
      if (options.ranges) {
        if (!options.ranges.length) throw Error('pages');
        groups = options.ranges.map(({ from, to }) => {
          if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > count || to < from) {
            throw Error('pages');
          }
          const indices: number[] = [];
          for (let i = from; i <= to; i++) indices.push(i - 1);
          return indices;
        });
      } else if (options.pages?.trim()) {
        groups = pageIndices(options.pages, count).map((i) => [i]);
      } else {
        groups = doc.getPageIndices().map((i) => [i]);
      }
      if (options.mergeRanges) {
        await append(out, doc, groups.flat());
      } else {
        for (const [idx, indices] of groups.entries()) {
          const one = await PDFDocument.create();
          await append(one, doc, indices);
          const name = options.ranges
            ? `range-${String(idx + 1).padStart(3, '0')}-p${indices[0] + 1}-${indices[indices.length - 1] + 1}.pdf`
            : `page-${String(indices[0] + 1).padStart(3, '0')}.pdf`;
          parts[name] = await one.save({ addDefaultPage: false });
        }
        return archive();
      }
    } else if (id === 'extract' || id === 'organize' || id === 'delete') {
      const selected = pageIndices(options.pages ?? '', doc.getPageCount());
      const keep =
        id !== 'delete' ? selected : doc.getPageIndices().filter((i) => !selected.includes(i));
      if (!keep.length) throw Error('empty');
      await append(out, doc, keep);
    } else {
      out = doc;
      if (id === 'rotate') {
        const indices = options.pages?.trim()
          ? pageIndices(options.pages, out.getPageCount())
          : out.getPageIndices();
        for (const i of indices) {
          const page = out.getPage(i);
          page.setRotation(
            degrees((((page.getRotation().angle + (options.rotation ?? 90)) % 360) + 360) % 360),
          );
        }
      } else if (id === 'numbers') {
        const font = await out.embedFont('Helvetica');
        for (const [i, page] of out.getPages().entries()) {
          const view = display(page);
          const text = String(i + 1);
          const size = Math.min(
            12,
            (view.width * 0.8) / font.widthOfTextAtSize(text, 1),
            view.height * 0.15,
          );
          const left = (view.width - font.widthOfTextAtSize(text, size)) / 2;
          page.drawText(text, {
            ...view.position(left, Math.min(18, view.height * 0.1)),
            size,
            font,
            opacity: 1,
          });
        }
      } else if (id === 'watermark') {
        await applyWatermark(out, options.watermark ?? { kind: 'text', text: options.text });
      } else if (id === 'sign' && options.signatures) {
        if (!options.signatures.length || options.signatures.length > MAX_SIGNATURES) throw Error('stamp');
        for (const { png, placements } of options.signatures) {
          if (!placements.length) throw Error('pages');
          for (const p of placements) {
            checkPage(p.page, out.getPageCount());
            if (!(visibleSignatureFraction(p) >= 0.5 - 1e-12 && p.size > 0 && p.size <= 1)) {
              throw Error('stamp');
            }
          }
          // Reuse the embedded image even when every page is signed.
          const image = await out.embedPng(png);
          for (const p of placements) {
            const page = out.getPage(p.page - 1);
            const view = display(page);
            const box = signatureRect(p, view.width, view.height, image);
            // Clip only the signature, even if the PDF's crop box is later enlarged.
            const cropped = visibleSignatureFraction(p) < 1;
            if (cropped) {
              const { x, y, width, height } = page.getCropBox();
              page.pushOperators(pushGraphicsState(), rectangle(x, y, width, height), clip(), endPath());
            }
            page.drawImage(image, {
              ...view.position(box.left * view.width, (1 - box.top - box.height) * view.height),
              width: box.width * view.width,
              height: box.height * view.height,
            });
            if (cropped) page.pushOperators(popGraphicsState());
          }
        }
      } else if (id === 'sign' || id === 'text') {
        const s = options.stamp;
        if (!s) throw Error('stamp');
        checkPage(s.page, out.getPageCount());
        if (id === 'text' && options.text !== undefined && !options.text.trim()) throw Error('text');
        const page = out.getPage(s.page - 1);
        const view = display(page);
        const image = await out.embedPng(s.png);
        page.drawImage(image, {
          ...view.position(s.left * view.width, (1 - s.top - s.height) * view.height),
          width: s.width * view.width,
          height: s.height * view.height,
        });
      } else if (id === 'crop') {
        if (options.resize) {
          const { width, height } = options.resize;
          if (
            !Number.isFinite(width) ||
            !Number.isFinite(height) ||
            width < 10 ||
            height < 10 ||
            width > 20000 ||
            height > 20000
          ) {
            throw Error('resize');
          }
          for (const page of out.getPages()) {
            const box = page.getCropBox();
            const angle = ((page.getRotation().angle % 360) + 360) % 360;
            const swap = angle === 90 || angle === 270;
            const physicalW = swap ? height : width;
            const physicalH = swap ? width : height;
            // Translate first, then scale: pdf-lib wraps the previous stream, so
            // the result is scale(content - cropOrigin) and starts at (0, 0).
            // shortcut: annotations are not transformed, upgrade if forms must stay pinned
            page.translateContent(-box.x, -box.y);
            page.scaleContent(physicalW / box.width, physicalH / box.height);
            page.setMediaBox(0, 0, physicalW, physicalH);
            page.setCropBox(0, 0, physicalW, physicalH);
          }
        } else {
          for (const [i, page] of out.getPages().entries()) {
            const rect = options.crops?.[i] ?? { x: 0, y: 0, width: 1, height: 1 };
            if (
              ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
              rect.x < 0 ||
              rect.y < 0 ||
              rect.width <= 0 ||
              rect.height <= 0 ||
              rect.x + rect.width > 1.0001 ||
              rect.y + rect.height > 1.0001
            ) {
              throw Error('crop');
            }
            const view = display(page);
            const u0 = rect.x * view.width;
            const u1 = (rect.x + rect.width) * view.width;
            const v0 = (1 - rect.y - rect.height) * view.height;
            const v1 = (1 - rect.y) * view.height;
            const points = [
              view.position(u0, v0),
              view.position(u1, v0),
              view.position(u0, v1),
              view.position(u1, v1),
            ];
            const xs = points.map((p) => p.x);
            const ys = points.map((p) => p.y);
            const x = Math.min(...xs);
            const y = Math.min(...ys);
            const w = Math.max(...xs) - x;
            const h = Math.max(...ys) - y;
            if (w < 1 || h < 1) throw Error('crop');
            page.setMediaBox(x, y, w, h);
            page.setCropBox(x, y, w, h);
          }
        }
      } else throw Error('unknown');
    }
  }
  const data = await out.save({ useObjectStreams: true, addDefaultPage: false });
  return { data, ext: 'pdf' };
}
