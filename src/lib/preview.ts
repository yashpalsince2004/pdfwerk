import type { openPdf } from './raster';
import { parsePageNumbers } from './files.ts';

type Renderer = Awaited<ReturnType<typeof openPdf>>;

function serializeSequence(pages: number[]) {
  const parts: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    const start = pages[i];
    let end = start;
    while (pages[i + 1] === end + 1) end = pages[(i += 1)];
    parts.push(start === end ? String(start) : `${start}-${end}`);
  }
  return parts.join(', ');
}

/**
 * Shared left-pane PDF page preview for single-PDF tools (Compress, Repair, OCR,
 * Rotate, Delete, Extract, Numbers, PDF to JPG/Word/PowerPoint/Excel/PDF-A).
 * Supports click-to-select pages for Extract, Delete, and Rotate.
 */
export function createPdfPreview(
  pdf: Renderer,
  file: File,
  id: string,
  de: boolean,
  onClear: () => void,
  onSelect: () => void = () => {},
) {
  const t = (german: string, english: string) => (de ? german : english);
  const filenameEl = document.querySelector<HTMLElement>('#tool-filename')!;
  const countEl = document.querySelector<HTMLElement>('#tool-page-count')!;
  const clearBtn = document.querySelector<HTMLButtonElement>('#tool-clear')!;
  const listEl = document.querySelector<HTMLElement>('#tool-page-list')!;
  const pagesInput = document.querySelector<HTMLInputElement>('[name="pages"]');
  const rotationSelect = document.querySelector<HTMLSelectElement>('[name="rotation"]');
  const selectable = ['extract', 'delete', 'rotate'].includes(id);

  const thumbCache = new Map<number, { url: string; width: number; height: number }>();
  // Protect applies to the whole file and shows a single cover thumbnail.
  const previewCount = id === 'protect' ? 1 : pdf.count;
  const revealStep = 20;
  let revealed = 0;
  let rendering = false;
  let closed = false;

  filenameEl.textContent = file.name;
  filenameEl.title = file.name;
  countEl.textContent = `${pdf.count} ${pdf.count === 1 ? t('Seite', 'page') : t('Seiten', 'pages')}`;

  function parsedPages(): number[] {
    return parsePageNumbers(pagesInput?.value ?? '', pdf.count);
  }

  function matchedPages() {
    const raw = pagesInput?.value.trim() ?? '';
    if (!raw && id === 'rotate') {
      return new Set(Array.from({ length: pdf.count }, (_, i) => i + 1));
    }
    return new Set(parsedPages());
  }

  function togglePage(pageNum: number) {
    if (!selectable || !pagesInput) return;
    let current = parsedPages();
    if (current.includes(pageNum)) {
      current = current.filter((p) => p !== pageNum);
    } else {
      current.push(pageNum);
      if (id !== 'extract') current.sort((a, b) => a - b);
    }
    pagesInput.value = serializeSequence(current);
    onSelect();
    sync();
  }

  function sync() {
    const hasExplicit = Boolean(pagesInput?.value.trim());
    const matched = matchedPages();
    const rot = Number(rotationSelect?.value ?? 0);
    listEl.querySelectorAll<HTMLElement>('.tool-page-card').forEach((card) => {
      const pageNum = Number(card.dataset.toolPage);
      const hit = matched.has(pageNum);
      const selected = id === 'extract' ? hit : id === 'rotate' ? hasExplicit && hit : false;
      card.classList.toggle('is-selected', selected);
      card.classList.toggle(
        'is-outside',
        (id === 'extract' && matched.size > 0 && !hit) || (id === 'rotate' && hasExplicit && !hit),
      );
      card.classList.toggle('is-delete', id === 'delete' && hit);
      if (selectable) {
        card.setAttribute('aria-pressed', String(id === 'delete' ? hit : selected));
      }
      const img = card.querySelector<HTMLImageElement>('img');
      if (img) img.style.transform = id === 'rotate' ? `rotate(${hit ? rot : 0}deg)` : '';
    });
  }

  function pageNode(pageNum: number) {
    const card = document.createElement('div');
    card.className = 'tool-page-card';
    card.dataset.toolPage = String(pageNum);
    if (selectable) {
      card.classList.add('is-clickable');
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      card.setAttribute('aria-label', t(`Seite ${pageNum} auswählen`, `Select page ${pageNum}`));
      card.onclick = () => togglePage(pageNum);
      card.onkeydown = (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        togglePage(pageNum);
      };
    }

    const frame = document.createElement('div');
    frame.className = 'tool-page-frame';
    const cached = thumbCache.get(pageNum);
    if (cached) {
      frame.style.aspectRatio = `${cached.width} / ${cached.height}`;
      const img = document.createElement('img');
      img.alt = '';
      img.src = cached.url;
      frame.append(img);
    }
    if (id === 'numbers') {
      const badge = document.createElement('span');
      badge.className = 'tool-page-badge';
      badge.textContent = String(pageNum);
      frame.append(badge);
    }

    const num = document.createElement('span');
    num.className = 'tool-page-num';
    num.textContent = String(pageNum);
    card.append(frame);
    if (id !== 'protect') card.append(num);
    return card;
  }

  function moreButton() {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'split-more';
    btn.textContent = t('Mehr anzeigen', 'Show more');
    btn.onclick = () => revealMore();
    return btn;
  }

  function revealMore() {
    const start = revealed;
    revealed = Math.min(previewCount, revealed + revealStep);
    if (start === 0) listEl.replaceChildren();
    else listEl.querySelector('.split-more')?.remove();
    const frag = document.createDocumentFragment();
    for (let i = start; i < revealed; i++) frag.append(pageNode(i + 1));
    listEl.append(frag);
    if (revealed < previewCount) listEl.append(moreButton());
    sync();
    void renderThumbnails();
  }

  async function renderThumbnails() {
    if (rendering || closed) return;
    rendering = true;
    try {
      while (!closed) {
        const next = [...listEl.querySelectorAll<HTMLElement>('.tool-page-card')]
          .map((el) => Number(el.dataset.toolPage))
          .find((n) => !thumbCache.has(n));
        if (!next) break;
        const { canvas, width, height } = await pdf.render(next, 260);
        if (closed) return;
        const url = canvas.toDataURL('image/jpeg', 0.8);
        canvas.width = canvas.height = 0;
        thumbCache.set(next, { url, width, height });
        const frame = listEl.querySelector<HTMLElement>(
          `.tool-page-card[data-tool-page="${next}"] .tool-page-frame`,
        );
        if (frame) {
          frame.style.aspectRatio = `${width} / ${height}`;
          const img = document.createElement('img');
          img.alt = '';
          img.src = url;
          const badge = frame.querySelector('.tool-page-badge');
          frame.replaceChildren(img, ...(badge ? [badge] : []));
          sync();
        }
      }
    } catch {
      // Non-fatal preview error; processing validates on submit.
    } finally {
      rendering = false;
    }
  }

  clearBtn.onclick = () => onClear();
  revealMore();

  return {
    sync,
    close() {
      closed = true;
      clearBtn.onclick = null;
      listEl.replaceChildren();
      thumbCache.clear();
    },
  };
}
