import { loadPdf } from './load.ts';
import { unicodeWriter } from './unicode.ts';
import { type PDFFont, type PDFPage } from 'pdf-lib';
import { display } from './operations.ts';
import { renderPages } from './raster.ts';

interface Worker {
  recognize(
    image: HTMLCanvasElement,
    options: object,
    output: { tsv: boolean },
  ): Promise<{ data: { tsv: string } }>;
  terminate(): Promise<void>;
}
type Engine = { createWorker(language: string, oem: number, options: object): Promise<Worker> };

export async function startWorker(language: string) {
  const host = window as Window & { Tesseract?: Engine };
  const dist = new URL('/ocr/', window.location.origin).href;
  try {
    if (!host.Tesseract) {
      await new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        script.src = dist + 'tesseract.min.js';
        script.onload = () => resolve();
        script.onerror = () => reject(Error('ocrLoad'));
        document.head.append(script);
      });
    }
    return await host.Tesseract!.createWorker(language, 1, {
      workerPath: dist + 'worker.min.js',
      corePath: dist,
      langPath: dist,
      workerBlobURL: false,
      cacheMethod: 'none',
      errorHandler: () => {},
    });
  } catch {
    throw Error('ocrLoad');
  }
}

// TSV word boxes use top-left image coordinates. Keep the original page artwork intact.
export function addWords(page: PDFPage, font: PDFFont, tsv: string, width: number, height: number) {
  const view = display(page);
  const supported = new Set(font.getCharacterSet());
  const unicode = [];
  // Keep reading order by using one encoding for the whole page.
  const useUnicode = [...tsv].some((c) => c > ' ' && !supported.has(c.codePointAt(0)!));
  let count = 0;
  for (const row of tsv.split(/\r?\n/)) {
    const fields = row.split('\t');
    if (fields[0] !== '5' || fields.length < 12) continue;
    const [x, y, w, h] = fields.slice(6, 10).map(Number);
    if (
      ![x, y, w, h].every(Number.isFinite) ||
      x < 0 ||
      y < 0 ||
      w <= 0 ||
      h <= 0 ||
      x + w > width ||
      y + h > height
    )
      continue;
    const text = fields[11].trim().normalize('NFC');
    if (!text) continue;
    if (useUnicode) {
      const pos = view.position((x * view.width) / width, (1 - (y + h) / height) * view.height);
      unicode.push({ text, pos, w: (w * view.width) / width, h: (h * view.height) / height });
      continue;
    }
    const size = Math.min(
      (h * view.height) / height,
      (w * view.width) / width / font.widthOfTextAtSize(text, 1),
    );
    page.drawText(text, {
      ...view.position((x * view.width) / width, (1 - (y + h) / height) * view.height),
      font,
      size,
      opacity: 0,
    });
    count++;
  }
  if (unicode.length) {
    const write = unicodeWriter(page, new Set(unicode.flatMap(({ text }) => [...text])));
    for (const { text, pos, w, h } of unicode) write(text, pos.x, pos.y, pos.rotate.angle, w, h);
  }
  return count + unicode.length;
}

export async function recognize(file: File, language: string, progress?: (page: number) => void) {
  const pdf = await loadPdf(file);
  const font = await pdf.embedFont('Helvetica');
  const worker = await startWorker(language);
  let words = 0;
  try {
    await renderPages(file, null, 2400, async (canvas, i) => {
      progress?.(i);
      const { data } = await worker.recognize(canvas, {}, { tsv: true });
      words += addWords(pdf.getPage(i - 1), font, data.tsv, canvas.width, canvas.height);
    });
  } finally {
    await worker.terminate();
  }
  if (!words) throw Error('noText');
  return pdf.save({ addDefaultPage: false, updateFieldAppearances: false });
}
