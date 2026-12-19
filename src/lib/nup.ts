import type { openPdf } from './raster';
import {
  nupCellSlot,
  resolveNupLayout,
  type NupFillOrder,
  type NupOptions,
  type NupOrientation,
  type NupPaper,
  type ResolvedNupLayout,
} from './nup-layout.ts';

type Renderer = Awaited<ReturnType<typeof openPdf>>;
type CachedThumb = { url: string; width: number; height: number };

const DEFAULT_COLS = 2;
const DEFAULT_ROWS = 1;

/**
 * Interactive single-sheet live preview and controls controller for the
 * Pages per sheet (`nup`) tool.
 */
export function createNup(
  pdf: Renderer,
  file: File,
  de: boolean,
  onClear: () => void,
  onChange: () => void,
) {
  const t = (german: string, english: string) => (de ? german : english);
  const filenameEl = document.querySelector<HTMLElement>('#nup-filename')!;
  const countEl = document.querySelector<HTMLElement>('#nup-page-count')!;
  const clearBtn = document.querySelector<HTMLButtonElement>('#nup-clear')!;
  const sheetNavEl = document.querySelector<HTMLElement>('#nup-sheet-nav')!;
  const prevSheetBtn = document.querySelector<HTMLButtonElement>('#nup-prev-sheet')!;
  const nextSheetBtn = document.querySelector<HTMLButtonElement>('#nup-next-sheet')!;
  const sheetPosEl = document.querySelector<HTMLElement>('#nup-sheet-pos')!;
  const sheetEl = document.querySelector<HTMLElement>('#nup-sheet')!;
  const gridEl = document.querySelector<HTMLElement>('#nup-grid')!;
  const captionEl = document.querySelector<HTMLElement>('#nup-caption')!;
  const summaryEl = document.querySelector<HTMLElement>('#nup-summary')!;
  const customGridEl = document.querySelector<HTMLElement>('#nup-custom-grid')!;
  const colsInput = document.querySelector<HTMLInputElement>('[name="nupCols"]')!;
  const rowsInput = document.querySelector<HTMLInputElement>('[name="nupRows"]')!;
  const marginInput = document.querySelector<HTMLInputElement>('[name="nupMargin"]')!;
  const gapInput = document.querySelector<HTMLInputElement>('[name="nupGap"]')!;
  const borderInput = document.querySelector<HTMLInputElement>('[name="nupBorder"]')!;

  const presetBtns = [...document.querySelectorAll<HTMLButtonElement>('[data-nup-preset]')];
  const paperBtns = [...document.querySelectorAll<HTMLButtonElement>('[data-nup-paper]')];
  const orientBtns = [...document.querySelectorAll<HTMLButtonElement>('[data-nup-orient]')];
  const fillBtns = [...document.querySelectorAll<HTMLButtonElement>('[data-nup-fill]')];

  let preset = '2';
  let paper: NupPaper = 'a4';
  let orientation: NupOrientation = 'landscape';
  let orientPinned = false;
  let fillOrder: NupFillOrder = 'across';
  let sheetIndex = 0;
  let closed = false;
  let rendering = false;
  const thumbCache = new Map<number, CachedThumb>();

  filenameEl.textContent = file.name;
  filenameEl.title = file.name;
  countEl.textContent = `${pdf.count} ${pdf.count === 1 ? t('Seite', 'page') : t('Seiten', 'pages')}`;

  colsInput.value = String(DEFAULT_COLS);
  rowsInput.value = String(DEFAULT_ROWS);
  marginInput.value = '18';
  gapInput.value = '10';
  borderInput.checked = false;

  function syncPressed(buttons: HTMLButtonElement[], key: 'nupPreset' | 'nupPaper' | 'nupOrient' | 'nupFill', active: string) {
    for (const btn of buttons) btn.setAttribute('aria-pressed', String(btn.dataset[key] === active));
  }

  function rawNumber(el: HTMLInputElement) {
    return el.value === '' ? NaN : Number(el.value);
  }

  function values(): NupOptions {
    const options: NupOptions = {
      paper,
      orientation,
      fillOrder,
      margin: rawNumber(marginInput),
      gap: rawNumber(gapInput),
      border: borderInput.checked,
    };
    if (preset === 'custom') {
      options.cols = rawNumber(colsInput);
      options.rows = rawNumber(rowsInput);
    } else {
      options.perSheet = Number(preset);
    }
    return options;
  }

  function previewLayout(): { layout: ResolvedNupLayout; error?: string } {
    try {
      return { layout: resolveNupLayout(values()) };
    } catch (err) {
      const code = err instanceof Error ? err.message : 'pages';
      const cols = Math.min(8, Math.max(1, Math.round(Number(colsInput.value) || DEFAULT_COLS)));
      const rows = Math.min(8, Math.max(1, Math.round(Number(rowsInput.value) || DEFAULT_ROWS)));
      const fallback: NupOptions = {
        paper,
        orientation,
        fillOrder,
        margin: Math.max(0, Number(marginInput.value) || 0),
        gap: Math.max(0, Number(gapInput.value) || 0),
        border: borderInput.checked,
        ...(preset === 'custom' ? { cols, rows } : { perSheet: Number(preset) }),
      };
      try {
        return {
          layout: resolveNupLayout(fallback),
          error: code === 'nupMargin'
            ? t('Rand und Abstand sind zu groß für das Papier.', 'Margin and gap exceed paper size.')
            : t('Spalten und Zeilen müssen zwischen 1 und 8 liegen.', 'Columns and rows must be between 1 and 8.'),
        };
      } catch {
        return {
          layout: resolveNupLayout({ paper, orientation, fillOrder, border: borderInput.checked, perSheet: 2 }),
          error: t('Rand und Abstand sind zu groß für das Papier.', 'Margin and gap exceed paper size.'),
        };
      }
    }
  }

  function filledPageNode(thumb: CachedThumb, pageNum: number, cellAspect: number) {
    const wrap = document.createElement('div');
    wrap.className = 'nup-slot-page';
    const pageAspect = thumb.width / thumb.height;
    const widthPct = pageAspect >= cellAspect ? 100 : (pageAspect / cellAspect) * 100;
    wrap.style.width = `${widthPct}%`;
    wrap.style.aspectRatio = `${thumb.width} / ${thumb.height}`;
    const img = document.createElement('img');
    img.src = thumb.url;
    img.alt = t(`Seite ${pageNum}`, `Page ${pageNum}`);
    wrap.append(img);
    return wrap;
  }

  async function renderMissingThumbs(pagesNeeded: number[], cellAspect: number) {
    if (rendering || closed || !pagesNeeded.length) return;
    rendering = true;
    try {
      for (const pageNum of pagesNeeded) {
        if (closed) return;
        if (!thumbCache.has(pageNum)) {
          const { canvas, width, height } = await pdf.render(pageNum, 420);
          if (closed) return;
          const url = canvas.toDataURL('image/jpeg', 0.85);
          canvas.width = canvas.height = 0;
          thumbCache.set(pageNum, { url, width, height });
        }
        const thumb = thumbCache.get(pageNum);
        const slot = gridEl.querySelector<HTMLElement>(`.nup-slot.is-filled[data-page="${pageNum}"]`);
        if (thumb && slot) {
          slot.classList.remove('is-pending');
          slot.replaceChildren(filledPageNode(thumb, pageNum, cellAspect));
        }
      }
    } catch {
      // Non-fatal preview error; submit validates and surfaces errors cleanly.
    } finally {
      rendering = false;
      const pending = [...gridEl.querySelectorAll<HTMLElement>('.nup-slot.is-filled[data-page]')]
        .map((el) => Number(el.dataset.page))
        .filter((n) => !thumbCache.has(n));
      if (pending.length && !closed) void renderMissingThumbs(pending, cellAspect);
    }
  }

  function render() {
    syncPressed(presetBtns, 'nupPreset', preset);
    syncPressed(paperBtns, 'nupPaper', paper);
    syncPressed(orientBtns, 'nupOrient', orientation);
    syncPressed(fillBtns, 'nupFill', fillOrder);
    customGridEl.hidden = preset !== 'custom';

    const { layout, error } = previewLayout();
    const sheetCount = Math.ceil(pdf.count / layout.perSheet);
    sheetIndex = Math.max(0, Math.min(sheetIndex, sheetCount - 1));

    sheetEl.style.aspectRatio = `${layout.sheetW} / ${layout.sheetH}`;
    sheetEl.style.setProperty('--nup-num-ratio', String(layout.sheetW / layout.sheetH));
    const innerW = Math.max(1, layout.sheetW - layout.margin * 2);
    const innerH = Math.max(1, layout.sheetH - layout.margin * 2);
    gridEl.style.top = `${(layout.margin / layout.sheetH) * 100}%`;
    gridEl.style.bottom = `${(layout.margin / layout.sheetH) * 100}%`;
    gridEl.style.left = `${(layout.margin / layout.sheetW) * 100}%`;
    gridEl.style.right = `${(layout.margin / layout.sheetW) * 100}%`;
    gridEl.style.gridTemplateColumns = `repeat(${layout.cols}, minmax(0, 1fr))`;
    gridEl.style.gridTemplateRows = `repeat(${layout.rows}, minmax(0, 1fr))`;
    gridEl.style.columnGap = `${(layout.gap / innerW) * 100}%`;
    gridEl.style.rowGap = `${(layout.gap / innerH) * 100}%`;

    const cellAspect = layout.cellW / layout.cellH;
    const startPage = sheetIndex * layout.perSheet + 1;
    const needed: number[] = [];
    const nodes: HTMLElement[] = [];

    for (let row = 0; row < layout.rows; row++) {
      for (let col = 0; col < layout.cols; col++) {
        const slotIndex = nupCellSlot(col, row, layout.cols, layout.rows, layout.fillOrder);
        const pageNum = startPage + slotIndex;
        const cell = document.createElement('div');
        cell.className = 'nup-slot';
        if (layout.border) cell.classList.add('has-border');
        cell.dataset.slot = String(slotIndex + 1);
        if (pageNum <= pdf.count) {
          cell.classList.add('is-filled');
          cell.dataset.page = String(pageNum);
          const thumb = thumbCache.get(pageNum);
          if (thumb) {
            cell.append(filledPageNode(thumb, pageNum, cellAspect));
          } else {
            cell.classList.add('is-pending');
            const num = document.createElement('span');
            num.className = 'nup-slot-num';
            num.textContent = String(pageNum);
            cell.append(num);
            needed.push(pageNum);
          }
        } else {
          cell.classList.add('is-empty');
          const num = document.createElement('span');
          num.className = 'nup-slot-num';
          num.textContent = String(slotIndex + 1);
          cell.append(num);
        }
        nodes.push(cell);
      }
    }
    gridEl.replaceChildren(...nodes);

    sheetNavEl.hidden = sheetCount <= 1;
    sheetPosEl.textContent = `${sheetIndex + 1} / ${sheetCount}`;
    prevSheetBtn.disabled = sheetIndex <= 0;
    nextSheetBtn.disabled = sheetIndex >= sheetCount - 1;

    captionEl.textContent = de
      ? `Blatt ${sheetIndex + 1} Vorschau · ${layout.cols}×${layout.rows} auf ${layout.paperLabel} ${layout.orientation === 'portrait' ? 'Hochformat' : 'Querformat'}`
      : `Sheet ${sheetIndex + 1} preview · ${layout.cols}×${layout.rows} on ${layout.orientation} ${layout.paperLabel}`;

    const pageWord = pdf.count === 1 ? t('Seite', 'page') : t('Seiten', 'pages');
    const sheetWord = sheetCount === 1 ? t('Blatt', 'sheet') : t('Blätter', 'sheets');
    const densityNote =
      layout.perSheet >= 9
        ? t(' · bei dieser Dichte wird Fließtext sehr klein', ' · at this density body text becomes small')
        : '';
    summaryEl.textContent = error || `${pdf.count} ${pageWord} → ${sheetCount} ${sheetWord}${densityNote}`;
    summaryEl.classList.toggle('is-warn', Boolean(error));

    if (needed.length) void renderMissingThumbs(needed, cellAspect);
  }

  for (const btn of presetBtns) {
    btn.onclick = () => {
      const next = btn.dataset.nupPreset!;
      if (next === 'custom' && preset !== 'custom') {
        const { layout } = previewLayout();
        colsInput.value = String(layout.cols);
        rowsInput.value = String(layout.rows);
      }
      preset = next;
      if (!orientPinned && preset !== 'custom') {
        orientation = preset === '2' || preset === '6' ? 'landscape' : 'portrait';
      }
      sheetIndex = 0;
      onChange();
      render();
    };
  }
  for (const btn of paperBtns) {
    btn.onclick = () => {
      paper = btn.dataset.nupPaper as NupPaper;
      onChange();
      render();
    };
  }
  for (const btn of orientBtns) {
    btn.onclick = () => {
      orientation = btn.dataset.nupOrient as NupOrientation;
      orientPinned = true;
      onChange();
      render();
    };
  }
  for (const btn of fillBtns) {
    btn.onclick = () => {
      fillOrder = btn.dataset.nupFill as NupFillOrder;
      onChange();
      render();
    };
  }

  prevSheetBtn.onclick = () => {
    if (sheetIndex <= 0) return;
    sheetIndex -= 1;
    render();
  };
  nextSheetBtn.onclick = () => {
    sheetIndex += 1;
    render();
  };
  clearBtn.onclick = () => onClear();

  render();

  return {
    values,
    sync: render,
    close() {
      closed = true;
      thumbCache.clear();
      gridEl.replaceChildren();
      for (const btn of [...presetBtns, ...paperBtns, ...orientBtns, ...fillBtns]) btn.onclick = null;
      prevSheetBtn.onclick = null;
      nextSheetBtn.onclick = null;
      clearBtn.onclick = null;
    },
  };
}
