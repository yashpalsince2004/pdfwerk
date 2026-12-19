import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';

import { checkPage, isEncrypted } from './files.ts';

export type TextLine = { text: string; x: number; y: number; size: number; width: number };
export type TextPage = { width: number; height: number; lines: TextLine[] };

type TextItem = {
  str: string;
  transform: number[];
  width: number;
  height: number;
  hasEOL?: boolean;
};

// Rebuild reading-order lines from positioned PDF.js text runs.
// Grouping happens in PDF space; the optional viewport transform then maps the
// line anchors to top-down page coordinates for slide placement.
export function textLines(
  items: ReadonlyArray<TextItem>,
  transform: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0],
): TextLine[] {
  const runs = items
    .filter((item) => item.str && item.str.trim())
    .map((item) => ({
      text: item.str,
      x: item.transform[4],
      y: item.transform[5],
      size: Math.max(1, Math.abs(item.transform[3]) || item.height || 10),
      width: Math.max(0, item.width || 0),
      eol: Boolean(item.hasEOL),
    }))
    .sort((first, second) => second.y - first.y || first.x - second.x);
  const lines: (TextLine & { end: number; eol: boolean })[] = [];
  let current: (TextLine & { end: number; eol: boolean }) | undefined;
  for (const run of runs) {
    if (!current || current.eol || Math.abs(current.y - run.y) > Math.max(2, current.size * 0.45)) {
      current = { ...run, end: run.x + run.width };
      lines.push(current);
      continue;
    }
    const gap = run.x - current.end;
    const space =
      gap > Math.max(1.5, current.size * 0.18) &&
      !/\s$/.test(current.text) &&
      !/^\s/.test(run.text);
    current.text += (space ? ' ' : '') + run.text;
    current.width = Math.max(current.width, run.x + run.width - current.x);
    current.end = run.x + run.width;
    current.size = Math.max(current.size, run.size);
    current.eol = run.eol;
  }
  const [a, b, c, d, e, f] = transform;
  const sizeScale = Math.hypot(c, d) || 1;
  const widthScale = Math.hypot(a, b) || 1;
  return lines
    .map((line) => {
      const text = line.text.replace(/\s+/g, ' ').trim();
      const size = line.size * sizeScale;
      return {
        text,
        x: a * line.x + c * line.y + e,
        y: b * line.x + d * line.y + f,
        size,
        width: Math.max(line.width * widthScale, text.length * size * 0.5),
      };
    })
    .filter((line) => line.text);
}

export async function openPdf(file: File) {
  const browser = typeof window !== 'undefined';
  if (browser) {
    GlobalWorkerOptions.workerSrc = (
      await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
    ).default;
  }
  const base = browser ? '/pdfjs/' : 'node_modules/pdfjs-dist/';
  const task = getDocument({
    data: await file.arrayBuffer(),
    cMapUrl: base + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: base + 'standard_fonts/',
    iccUrl: base + 'iccs/',
    wasmUrl: base + 'wasm/',
  });

  try {
    const pdf = await task.promise;
    if (!pdf.numPages) throw Error('noPages');
    return {
      count: pdf.numPages,
      close: () => task.destroy(),
      async render(index: number, maxEdge: number) {
        checkPage(index, pdf.numPages);
        const page = await pdf.getPage(index);
        try {
          const { width, height } = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: maxEdge / Math.max(width, height) });
          const canvas = document.createElement('canvas');
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          await page.render({ canvas, viewport }).promise;
          return { canvas, width, height };
        } finally {
          page.cleanup();
        }
      },
      async text(index: number): Promise<TextPage> {
        checkPage(index, pdf.numPages);
        const page = await pdf.getPage(index);
        try {
          const viewport = page.getViewport({ scale: 1 });
          const content = await page.getTextContent();
          return {
            width: viewport.width,
            height: viewport.height,
            lines: textLines(
              content.items as TextItem[],
              viewport.transform as [number, number, number, number, number, number],
            ),
          };
        } finally {
          page.cleanup();
        }
      },
    };
  } catch (error) {
    await task.destroy();
    if (isEncrypted(error)) throw Error('encrypted');
    throw error;
  }
}

export async function extractText(file: File): Promise<TextPage[]> {
  const pdf = await openPdf(file);
  const pages: TextPage[] = [];
  try {
    for (let i = 1; i <= pdf.count; i++) pages.push(await pdf.text(i));
  } finally {
    await pdf.close();
  }
  return pages;
}

export async function renderPages(
  file: File,
  pageNumber: number | null,
  maxEdge: number,
  consume: (canvas: HTMLCanvasElement, index: number, width: number, height: number) => Promise<void>,
) {
  const pdf = await openPdf(file);
  try {
    if (pageNumber !== null) checkPage(pageNumber, pdf.count);
    for (let i = pageNumber ?? 1; i <= (pageNumber ?? pdf.count); i++) {
      const { canvas, width, height } = await pdf.render(i, maxEdge);
      try {
        await consume(canvas, i, width, height);
      } finally {
        canvas.width = canvas.height = 0;
      }
    }
  } finally {
    await pdf.close();
  }
}
export async function jpg(canvas: HTMLCanvasElement, quality: number) {
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error())), 'image/jpeg', quality),
  );
  return new Uint8Array(await blob.arrayBuffer());
}
