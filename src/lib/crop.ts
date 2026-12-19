import type { openPdf } from './raster';
import type { CropRect, ResizeSize } from './operations';

type Renderer = Awaited<ReturnType<typeof openPdf>>;
type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const FULL: CropRect = { x: 0, y: 0, width: 1, height: 1 };
const MIN_CROP = 0.03;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const pct = (value: number) => `${value * 100}%`;
const fieldValue = (value: number) => String(Math.round(value * 1000) / 10);
const numberValue = (value: number) => String(Math.round(value * 10) / 10);
const mm = (points: number) => Math.round((points * 25.4) / 72 * 10) / 10;
const points = (millimetres: number) => (millimetres * 72) / 25.4;

/**
 * Crop & resize workspace: one page at a time with eight crop handles and a
 * per-page crop, plus document-wide page size controls.
 */
export function createCrop(
  pdf: Renderer,
  file: File,
  de: boolean,
  onClear: () => void,
  onChange: () => void,
) {
  const t = (german: string, english: string) => (de ? german : english);
  const host = document.defaultView;
  const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
  const filenameEl = $<HTMLElement>('#crop-filename');
  const countEl = $('#crop-page-count');
  const clearBtn = $<HTMLButtonElement>('#crop-clear');
  const applyAllBtn = $<HTMLButtonElement>('#crop-apply-all');
  const resetBtn = $<HTMLButtonElement>('#crop-reset');
  const prevBtn = $<HTMLButtonElement>('#crop-prev-page');
  const nextBtn = $<HTMLButtonElement>('#crop-next-page');
  const posEl = $('#crop-page-pos');
  const pageEl = $<HTMLElement>('#crop-page');
  const canvasEl = $<HTMLCanvasElement>('#crop-canvas');
  const boxEl = $<HTMLElement>('#crop-box');
  const captionEl = $('#crop-caption');
  const summaryEl = $('#crop-summary');
  const submitBtn = $<HTMLButtonElement>('#crop-submit');
  const cropPanel = $<HTMLElement>('#crop-crop-panel');
  const resizePanel = $<HTMLElement>('#crop-resize-panel');
  const cropsInputs = {
    top: $<HTMLInputElement>('[name="cropTop"]'),
    right: $<HTMLInputElement>('[name="cropRight"]'),
    bottom: $<HTMLInputElement>('[name="cropBottom"]'),
    left: $<HTMLInputElement>('[name="cropLeft"]'),
  };
  const widthInput = $<HTMLInputElement>('[name="resizeWidth"]');
  const heightInput = $<HTMLInputElement>('[name="resizeHeight"]');
  const lockInput = $<HTMLInputElement>('[name="resizeLock"]');
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-crop-tab]')];
  const presetBtns = [...document.querySelectorAll<HTMLButtonElement>('[data-resize-preset]')];
  const handles = [...document.querySelectorAll<HTMLElement>('[data-crop-handle]')];
  const shades = {
    top: $<HTMLElement>('[data-crop-shade="top"]'),
    right: $<HTMLElement>('[data-crop-shade="right"]'),
    bottom: $<HTMLElement>('[data-crop-shade="bottom"]'),
    left: $<HTMLElement>('[data-crop-shade="left"]'),
  };

  const crops: CropRect[] = Array.from({ length: pdf.count }, () => ({ ...FULL }));
  let active = 0;
  let tab: 'crop' | 'resize' = 'crop';
  let pageW = 1;
  let pageH = 1;
  let resizeTouched = false;
  let renderToken = 0;
  let closed = false;
  let drag:
    | { handle: Handle | 'move'; startX: number; startY: number; rect: CropRect; bounds: DOMRect }
    | undefined;

  filenameEl.textContent = file.name;
  filenameEl.title = file.name;
  countEl.textContent = `${pdf.count} ${pdf.count === 1 ? t('Seite', 'page') : t('Seiten', 'pages')}`;

  function current() {
    return crops[active];
  }

  function syncOverlay() {
    const { x, y, width, height } = current();
    boxEl.style.left = pct(x);
    boxEl.style.top = pct(y);
    boxEl.style.width = pct(width);
    boxEl.style.height = pct(height);
    shades.top.style.cssText = `top:0;left:0;right:0;height:${pct(y)}`;
    shades.bottom.style.cssText = `bottom:0;left:0;right:0;height:${pct(1 - y - height)}`;
    shades.left.style.cssText = `top:${pct(y)};left:0;width:${pct(x)};height:${pct(height)}`;
    shades.right.style.cssText = `top:${pct(y)};right:0;width:${pct(1 - x - width)};height:${pct(height)}`;
  }

  function syncFields() {
    const { x, y, width, height } = current();
    cropsInputs.top.value = fieldValue(y);
    cropsInputs.right.value = fieldValue(1 - x - width);
    cropsInputs.bottom.value = fieldValue(1 - y - height);
    cropsInputs.left.value = fieldValue(x);
  }

  function updateSummary() {
    const cropped = crops.filter((c) => c.width < 1 || c.height < 1).length;
    if (tab === 'resize') {
      const w = Number(widthInput.value);
      const h = Number(heightInput.value);
      summaryEl.textContent =
        w > 0 && h > 0
          ? t(
              `Alle ${pdf.count} Seiten → ${w} × ${h} mm`,
              `All ${pdf.count} pages → ${w} × ${h} mm`,
            )
          : t('Bitte gib Breite und Höhe ein.', 'Enter a width and height.');
      summaryEl.classList.toggle('is-warn', !(w > 0 && h > 0));
      return;
    }
    const rect = current();
    const widthCut = Math.round((1 - rect.width) * 1000) / 10;
    const heightCut = Math.round((1 - rect.height) * 1000) / 10;
    const pageNote =
      widthCut || heightCut
        ? t(
            `Seite ${active + 1}: ${widthCut}% Breite und ${heightCut}% Höhe entfernt`,
            `Page ${active + 1}: ${widthCut}% width and ${heightCut}% height removed`,
          )
        : t(
            `Seite ${active + 1} ist noch nicht zugeschnitten.`,
            `Page ${active + 1} is not cropped yet.`,
          );
    const allNote = cropped
      ? t(
          `${cropped} von ${pdf.count} Seiten zugeschnitten.`,
          `${cropped} of ${pdf.count} pages cropped.`,
        )
      : t(
          'Ziehe die acht Punkte oder gib Ränder ein.',
          'Drag the eight handles or enter margins.',
        );
    summaryEl.textContent = `${pageNote} ${allNote}`;
    summaryEl.classList.remove('is-warn');
  }

  function syncPageNav() {
    posEl.textContent = `${active + 1} / ${pdf.count}`;
    prevBtn.disabled = active <= 0;
    nextBtn.disabled = active >= pdf.count - 1;
  }

  function setTab(next: 'crop' | 'resize') {
    tab = next;
    for (const btn of tabs) btn.setAttribute('aria-selected', String(btn.dataset.cropTab === next));
    cropPanel.hidden = next !== 'crop';
    resizePanel.hidden = next !== 'resize';
    pageEl.classList.toggle('is-resizing', next === 'resize');
    submitBtn.textContent =
      next === 'crop'
        ? t('Zugeschnittene PDF herunterladen', 'Download cropped PDF')
        : t('Skalierte PDF herunterladen', 'Download resized PDF');
    onChange();
    updateSummary();
  }

  function defaultSize(width: number, height: number) {
    return { w: mm(width), h: mm(height) };
  }

  function applySize(w: number, h: number) {
    widthInput.value = numberValue(w);
    heightInput.value = numberValue(h);
    resizeTouched = true;
    onChange();
    updateSummary();
  }

  function presetSize(preset: string) {
    const source = defaultSize(pageW, pageH);
    if (preset === 'original') return source;
    const base = preset === 'letter' ? { w: 215.9, h: 279.4 } : { w: 210, h: 297 };
    return source.w > source.h ? { w: base.h, h: base.w } : base;
  }

  function selectPreset(preset: string) {
    const size = presetSize(preset);
    for (const btn of presetBtns) {
      btn.setAttribute('aria-pressed', String(btn.dataset.resizePreset === preset));
    }
    applySize(size.w, size.h);
  }

  function syncLock(source: 'width' | 'height') {
    resizeTouched = true;
    for (const btn of presetBtns) btn.setAttribute('aria-pressed', 'false');
    if (lockInput.checked) {
      const ratio = pageH / pageW;
      if (source === 'width') {
        const value = Number(widthInput.value);
        if (value > 0) heightInput.value = numberValue(value * ratio);
      } else {
        const value = Number(heightInput.value);
        if (value > 0) widthInput.value = numberValue(value / ratio);
      }
    }
    onChange();
    updateSummary();
  }

  async function renderPage() {
    const token = ++renderToken;
    captionEl.textContent = t('Vorschau wird geladen…', 'Loading preview…');
    try {
      const { canvas, width, height } = await pdf.render(active + 1, 1500);
      if (closed || token !== renderToken) {
        canvas.width = canvas.height = 0;
        return;
      }
      pageW = width;
      pageH = height;
      canvasEl.width = canvas.width;
      canvasEl.height = canvas.height;
      canvasEl.getContext('2d')!.drawImage(canvas, 0, 0);
      canvas.width = canvas.height = 0;
      pageEl.style.aspectRatio = `${width} / ${height}`;
      captionEl.textContent =
        t(
          `Seite ${active + 1} von ${pdf.count} · ${mm(width)} × ${mm(height)} mm`,
          `Page ${active + 1} of ${pdf.count} · ${mm(width)} × ${mm(height)} mm`,
        );
      if (!resizeTouched) {
        const size = defaultSize(width, height);
        widthInput.value = numberValue(size.w);
        heightInput.value = numberValue(size.h);
      }
      syncOverlay();
      syncFields();
      updateSummary();
    } catch {
      if (!closed) captionEl.textContent = t('Vorschau nicht verfügbar.', 'Preview unavailable.');
    } finally {
      if (!closed && token === renderToken) {
        syncPageNav();
      }
    }
  }

  function goTo(next: number) {
    if (next < 0 || next >= pdf.count || next === active) return;
    active = next;
    syncPageNav();
    syncOverlay();
    syncFields();
    updateSummary();
    void renderPage();
  }

  function readMargins() {
    const top = Number(cropsInputs.top.value);
    const right = Number(cropsInputs.right.value);
    const bottom = Number(cropsInputs.bottom.value);
    const left = Number(cropsInputs.left.value);
    if (![top, right, bottom, left].every(Number.isFinite)) return;
    if (top < 0 || right < 0 || bottom < 0 || left < 0) return;
    const width = 1 - (left + right) / 100;
    const height = 1 - (top + bottom) / 100;
    if (width < MIN_CROP || height < MIN_CROP) return;
    crops[active] = { x: left / 100, y: top / 100, width, height };
    onChange();
    syncOverlay();
    updateSummary();
  }

  function applyAll() {
    const rect = { ...current() };
    for (let i = 0; i < crops.length; i++) crops[i] = { ...rect };
    syncFields();
    onChange();
    updateSummary();
  }

  function resetPage() {
    crops[active] = { ...FULL };
    syncOverlay();
    syncFields();
    onChange();
    updateSummary();
  }

  function startDrag(event: PointerEvent, handle: Handle | 'move') {
    if (event.button !== 0) return;
    event.preventDefault();
    drag = {
      handle,
      startX: event.clientX,
      startY: event.clientY,
      rect: { ...current() },
      bounds: pageEl.getBoundingClientRect(),
    };
    host?.addEventListener('pointermove', onDrag);
    host?.addEventListener('pointerup', endDrag);
    host?.addEventListener('pointercancel', endDrag);
  }

  function onDrag(event: PointerEvent) {
    if (!drag) return;
    const dx = drag.bounds.width ? (event.clientX - drag.startX) / drag.bounds.width : 0;
    const dy = drag.bounds.height ? (event.clientY - drag.startY) / drag.bounds.height : 0;
    let { x, y, width, height } = drag.rect;
    if (drag.handle === 'move') {
      x = clamp(x + dx, 0, 1 - width);
      y = clamp(y + dy, 0, 1 - height);
    } else {
      if (drag.handle.includes('w')) {
        const nextX = clamp(x + dx, 0, x + width - MIN_CROP);
        width = x + width - nextX;
        x = nextX;
      }
      if (drag.handle.includes('e')) width = clamp(width + dx, MIN_CROP, 1 - x);
      if (drag.handle.includes('n')) {
        const nextY = clamp(y + dy, 0, y + height - MIN_CROP);
        height = y + height - nextY;
        y = nextY;
      }
      if (drag.handle.includes('s')) height = clamp(height + dy, MIN_CROP, 1 - y);
    }
    crops[active] = { x, y, width, height };
    onChange();
    syncOverlay();
    syncFields();
    updateSummary();
  }

  function endDrag() {
    drag = undefined;
    host?.removeEventListener('pointermove', onDrag);
    host?.removeEventListener('pointerup', endDrag);
    host?.removeEventListener('pointercancel', endDrag);
  }

  for (const btn of tabs) {
    btn.onclick = () => setTab(btn.dataset.cropTab === 'resize' ? 'resize' : 'crop');
  }
  for (const btn of presetBtns) {
    btn.onclick = () => selectPreset(btn.dataset.resizePreset ?? 'a4');
  }
  for (const handle of handles) {
    handle.addEventListener('pointerdown', (event) =>
      startDrag(event, (handle.dataset.cropHandle ?? 'nw') as Handle),
    );
  }
  boxEl.addEventListener('pointerdown', (event) => {
    if (event.target === boxEl) startDrag(event, 'move');
  });
  for (const input of Object.values(cropsInputs)) input.oninput = readMargins;
  widthInput.oninput = () => syncLock('width');
  heightInput.oninput = () => syncLock('height');
  prevBtn.onclick = () => goTo(active - 1);
  nextBtn.onclick = () => goTo(active + 1);
  clearBtn.onclick = () => onClear();
  applyAllBtn.onclick = applyAll;
  resetBtn.onclick = resetPage;

  syncPageNav();
  syncOverlay();
  syncFields();
  updateSummary();
  void renderPage();

  return {
    values(): { crops: CropRect[]; resize?: ResizeSize } {
      if (tab === 'resize') {
        const width = Number(widthInput.value);
        const height = Number(heightInput.value);
        if (!(width > 0) || !(height > 0)) throw Error('resize');
        return { crops, resize: { width: points(width), height: points(height) } };
      }
      return { crops };
    },
    sync: updateSummary,
    close() {
      closed = true;
      endDrag();
      clearBtn.onclick = null;
      applyAllBtn.onclick = null;
      resetBtn.onclick = null;
      prevBtn.onclick = null;
      nextBtn.onclick = null;
      for (const btn of [...tabs, ...presetBtns]) btn.onclick = null;
      for (const input of Object.values(cropsInputs)) input.oninput = null;
      widthInput.oninput = null;
      heightInput.oninput = null;
      canvasEl.width = canvasEl.height = 0;
    },
  };
}
