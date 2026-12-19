import type { openPdf } from './raster';

type Renderer = Awaited<ReturnType<typeof openPdf>>;
const batchSize = 12;

// Keep the page sequence independent of the small set of mounted thumbnails.
export function organize(
  pdf: Renderer,
  de: boolean,
  changed: () => void,
  onError: (e: unknown) => void,
) {
  const order = document.querySelector<HTMLOListElement>('#page-order')!;
  const restore = document.querySelector<HTMLButtonElement>('#restore')!;
  const prev = document.querySelector<HTMLButtonElement>('#prev-batch')!;
  const next = document.querySelector<HTMLButtonElement>('#next-batch')!;
  const nav = document.querySelector<HTMLElement>('#page-nav')!;
  const range = document.querySelector<HTMLElement>('#batch-range')!;
  const original = Array.from({ length: pdf.count }, (_, i) => i + 1);
  let pages = original.slice();
  let start = 0;
  let dragIndex: number | null = null;
  let closed = false;
  let busy = false;
  const thumbnails = new Map<number, HTMLCanvasElement>();
  const t = (a: string, b: string) => (de ? a : b);

  function movePage(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || from >= pages.length || to >= pages.length) return;
    const [moved] = pages.splice(from, 1);
    pages.splice(to, 0, moved);
    start = Math.floor(to / batchSize) * batchSize;
    changed();
    void draw(to);
  }

  function clearDragState() {
    dragIndex = null;
    order.querySelectorAll('.is-dragging, .is-drop-target').forEach((el) => {
      el.classList.remove('is-dragging', 'is-drop-target');
    });
    prev.classList.remove('is-drop-target');
    next.classList.remove('is-drop-target');
  }

  async function draw(focus?: number) {
    const visible = pages.slice(start, start + batchSize);
    nav.hidden = pages.length <= batchSize;
    prev.disabled = start === 0;
    next.disabled = start + batchSize >= pages.length;
    range.textContent = start + 1 + '–' + (start + visible.length) + ' / ' + pages.length;
    restore.disabled = pages.length === original.length && pages.every((n, i) => n === original[i]);
    for (const [num, canvas] of thumbnails)
      if (!visible.includes(num)) {
        canvas.width = canvas.height = 0;
        thumbnails.delete(num);
      }
    const items = visible.map((num, index) => {
      const i = start + index;
      const item = document.createElement('li');
      item.dataset.page = String(num);
      item.tabIndex = -1;
      item.draggable = pages.length > 1;
      item.ondragstart = (event) => {
        if ((event.target as Element | null)?.closest('button') || pages.length <= 1) {
          event.preventDefault();
          return;
        }
        dragIndex = i;
        item.classList.add('is-dragging');
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', String(num));
        }
      };
      item.ondragover = (event) => {
        if (dragIndex === null) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        if (dragIndex !== i) item.classList.add('is-drop-target');
      };
      item.ondragleave = (event) => {
        if (!item.contains(event.relatedTarget as Node | null)) {
          item.classList.remove('is-drop-target');
        }
      };
      item.ondrop = (event) => {
        event.preventDefault();
        const from = dragIndex;
        clearDragState();
        if (from !== null && from !== i) movePage(from, i);
      };
      item.ondragend = () => clearDragState();
      const caption = document.createElement('strong');
      caption.textContent = t('Seite ', 'Page ') + num;
      const slot = document.createElement('div');
      slot.className = 'thumb';
      const thumb = thumbnails.get(num);
      if (thumb) slot.append(thumb);
      item.append(slot, caption);
      function button(symbol: string, label: string, disabled: boolean, delta: number) {
        const b = document.createElement('button');
        b.type = 'button';
        b.disabled = disabled;
        b.textContent = symbol;
        b.setAttribute('aria-label', label + ' ' + num);
        b.onclick = () => {
          if (delta) [pages[i], pages[i + delta]] = [pages[i + delta], pages[i]];
          else pages.splice(i, 1);
          const target = Math.min(i + delta, pages.length - 1);
          start = Math.floor(target / batchSize) * batchSize;
          changed();
          void draw(target);
        };
        item.append(b);
      }
      button('←', t('Nach vorne verschieben, Seite', 'Move earlier, page'), i === 0, -1);
      button('→', t('Nach hinten verschieben, Seite', 'Move later, page'), i === pages.length - 1, 1);
      button('×', t('Entfernen, Seite', 'Remove page'), pages.length === 1, 0);
      return item;
    });
    order.replaceChildren(...items);
    if (focus !== undefined) items[focus - start]?.focus();
    // A single rendering loop follows navigation, even on rapid page changes.
    if (busy) return;
    busy = true;
    try {
      while (!closed) {
        const missing = pages.slice(start, start + batchSize).find((n) => !thumbnails.has(n));
        if (missing === undefined) break;
        const { canvas } = await pdf.render(missing, 240);
        if (closed) return;
        const slot = order.querySelector('[data-page="' + missing + '"] .thumb');
        if (slot) {
          canvas.setAttribute('aria-hidden', 'true');
          thumbnails.set(missing, canvas);
          slot.replaceChildren(canvas);
        } else canvas.width = canvas.height = 0;
      }
    } catch (error) {
      if (!closed) onError(error);
    } finally {
      busy = false;
    }
  }
  function bindBatchDrop(button: HTMLButtonElement, targetIndex: () => number) {
    button.ondragover = (event) => {
      if (dragIndex === null || button.disabled) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      button.classList.add('is-drop-target');
    };
    button.ondragleave = () => button.classList.remove('is-drop-target');
    button.ondrop = (event) => {
      event.preventDefault();
      const from = dragIndex;
      const disabled = button.disabled;
      clearDragState();
      if (from !== null && !disabled) movePage(from, targetIndex());
    };
  }

  prev.onclick = () => {
    start -= batchSize;
    void draw();
  };
  next.onclick = () => {
    start += batchSize;
    void draw();
  };
  bindBatchDrop(prev, () => Math.max(0, start - 1));
  bindBatchDrop(next, () => Math.min(pages.length - 1, start + batchSize));
  restore.onclick = () => {
    pages = original.slice();
    start = 0;
    changed();
    void draw();
  };
  void draw();
  return {
    sequence: () => pages.join(','),
    close() {
      closed = true;
      dragIndex = null;
      prev.onclick = next.onclick = restore.onclick = null;
      prev.ondragover = prev.ondragleave = prev.ondrop = null;
      next.ondragover = next.ondragleave = next.ondrop = null;
      order.replaceChildren();
      thumbnails.clear();
    },
  };
}
