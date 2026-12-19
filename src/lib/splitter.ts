import type { SplitRange } from './operations';
import type { openPdf } from './raster';

type Renderer = Awaited<ReturnType<typeof openPdf>>;

/**
 * Interactive range/pages split controller with lazy boundary thumbnails and download-format state.
 */
export function createSplitter(pdf: Renderer, de: boolean, changed: () => void) {
  const t = (german: string, english: string) => (de ? german : english);
  const tabs = document.querySelectorAll<HTMLButtonElement>('[data-split-tab]');
  const submodes = document.querySelectorAll<HTMLButtonElement>('[data-range-mode]');
  const rangePanel = document.querySelector<HTMLElement>('#split-range-panel')!;
  const pagesPanel = document.querySelector<HTMLElement>('#split-pages-panel')!;
  const rangesBox = document.querySelector<HTMLElement>('#split-ranges')!;
  const addBtn = document.querySelector<HTMLButtonElement>('#add-range')!;
  const fixedWrap = document.querySelector<HTMLElement>('#split-fixed-wrap')!;
  const fixedInput = document.querySelector<HTMLInputElement>('[name="fixedStep"]')!;
  const pagesInput = document.querySelector<HTMLInputElement>('[name="splitPages"]')!;
  const downloadSelect = document.querySelector<HTMLSelectElement>('[name="splitDownload"]')!;
  const pageList = document.querySelector<HTMLElement>('#split-page-list')!;
  const pageCount = document.querySelector<HTMLElement>('#split-page-count')!;

  let tab: 'range' | 'pages' = 'range';
  let rangeMode: 'custom' | 'fixed' = 'custom';
  let customRanges: SplitRange[] = [{ from: 1, to: pdf.count }];
  let explicitEmpty = false;
  let revealed = 0;
  const revealStep = 20;
  let closed = false;
  let rendering = false;
  const thumbCache = new Map<number, string>();

  fixedInput.max = String(pdf.count);
  fixedInput.value = String(Math.min(2, pdf.count));
  pagesInput.value = '';
  downloadSelect.value = 'merged';

  function computedFixedRanges(): SplitRange[] | null {
    const step = fixedInput.valueAsNumber;
    if (!Number.isInteger(step) || step < 1 || step > pdf.count) return null;
    const out: SplitRange[] = [];
    for (let start = 1; start <= pdf.count; start += step) {
      out.push({ from: start, to: Math.min(start + step - 1, pdf.count) });
    }
    return out;
  }

  function validRange(r: SplitRange) {
    return Number.isInteger(r.from) && Number.isInteger(r.to) && r.from >= 1 && r.to <= pdf.count && r.to >= r.from;
  }

  function renderRangesList() {
    rangesBox.replaceChildren(
      ...customRanges.map((range, idx) => {
        const row = document.createElement('div');
        row.className = 'split-range-row';

        const head = document.createElement('div');
        head.className = 'split-range-head';
        const title = document.createElement('strong');
        title.textContent = t('Bereich ', 'Range ') + (idx + 1);
        head.append(title);

        if (customRanges.length > 1) {
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'split-remove';
          remove.textContent = '×';
          remove.setAttribute('aria-label', t('Bereich entfernen', 'Remove range') + ' ' + (idx + 1));
          remove.onclick = () => {
            customRanges.splice(idx, 1);
            changed();
            renderRangesList();
            void renderPreview();
          };
          head.append(remove);
        }

        const fields = document.createElement('div');
        fields.className = 'split-range-fields';

        const makeField = (labelText: string, value: number, onUpdate: (v: number) => void) => {
          const label = document.createElement('label');
          label.textContent = labelText;
          const inp = document.createElement('input');
          inp.type = 'number';
          inp.min = '1';
          inp.max = String(pdf.count);
          inp.step = '1';
          inp.required = true;
          inp.value = Number.isFinite(value) ? String(value) : '';
          inp.oninput = () => {
            onUpdate(inp.valueAsNumber);
            changed();
            void renderPreview();
          };
          label.append(inp);
          return label;
        };

        fields.append(
          makeField(t('Von Seite', 'From page'), range.from, (v) => {
            customRanges[idx].from = v;
          }),
          makeField(t('Bis Seite', 'To page'), range.to, (v) => {
            customRanges[idx].to = v;
          }),
        );

        row.append(head, fields);
        return row;
      }),
    );
  }

  function thumbNode(pageNum: number) {
    const figure = document.createElement('div');
    figure.className = 'split-thumb';
    figure.dataset.splitPage = String(pageNum);
    const frame = document.createElement('div');
    frame.className = 'split-thumb-frame';
    const cached = thumbCache.get(pageNum);
    if (cached) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = cached;
      frame.append(img);
    }
    const num = document.createElement('span');
    num.textContent = String(pageNum);
    figure.append(frame, num);
    return figure;
  }

  function pageNode(pageNumber: number, order: number, animate: boolean) {
    const node = thumbNode(pageNumber);
    node.classList.add('is-clickable');
    if (animate) {
      node.classList.add('is-new');
      node.style.setProperty('--i', String(order % revealStep));
    }
    node.setAttribute('role', 'button');
    node.tabIndex = 0;
    node.setAttribute('aria-label', t(`Seite ${pageNumber} auswählen`, `Select page ${pageNumber}`));
    node.onclick = () => togglePage(pageNumber);
    node.onkeydown = (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      togglePage(pageNumber);
    };
    return node;
  }

  function stackPages() {
    if (pdf.count <= 5) return Array.from({ length: pdf.count }, (_, index) => index + 1);
    return [
      ...new Set([
        1,
        Math.round(pdf.count * 0.25),
        Math.round(pdf.count * 0.5),
        Math.round(pdf.count * 0.75),
        pdf.count,
      ]),
    ];
  }

  function moreButton() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'split-more';
    button.textContent = t('Mehr anzeigen', 'Show more');
    button.onclick = () => revealMore();
    return button;
  }

  function revealMore() {
    const start = revealed;
    revealed = Math.min(pdf.count, revealed + revealStep);
    if (start === 0) {
      pageList.classList.remove('is-stack');
      pageList.replaceChildren();
    } else {
      pageList.querySelector('.split-more')?.remove();
    }
    const fragment = document.createDocumentFragment();
    for (let index = start; index < revealed; index += 1) {
      fragment.append(pageNode(index + 1, index - start, true));
    }
    pageList.append(fragment);
    if (revealed < pdf.count) pageList.append(moreButton());
    syncPageHighlights();
    void renderThumbnails();
  }

  function renderPageList() {
    pageCount.textContent = t(
      `${pdf.count} ${pdf.count === 1 ? 'Seite' : 'Seiten'}`,
      `${pdf.count} ${pdf.count === 1 ? 'page' : 'pages'}`,
    );
    revealed = 0;
    pageList.classList.add('is-stack');
    const stack = document.createElement('div');
    stack.className = 'split-stack';
    const pages = stackPages();
    pages.forEach((pageNumber, index) => {
      const position = index - (pages.length - 1) / 2;
      const node = thumbNode(pageNumber);
      node.classList.add('split-stack-card');
      node.style.setProperty('--x', `${position * 44}px`);
      node.style.setProperty('--r', `${position * 4}deg`);
      node.style.setProperty('--y', `${Math.abs(position) * 6}px`);
      node.style.setProperty('--i', String(index));
      node.style.zIndex = String(10 - Math.round(Math.abs(position)));
      stack.append(node);
    });
    pageList.replaceChildren(stack, moreButton());
  }

  function serializePages(pages: Set<number>) {
    const sorted = [...pages].sort((first, second) => first - second);
    const parts: string[] = [];
    for (let index = 0; index < sorted.length; index += 1) {
      const start = sorted[index];
      let end = start;
      while (sorted[index + 1] === end + 1) end = sorted[(index += 1)];
      parts.push(start === end ? String(start) : `${start}-${end}`);
    }
    return parts.join(', ');
  }

  // Clicking a thumbnail toggles that page; selecting all pages shifts back to the range option.
  function togglePage(pageNumber: number) {
    const pages = selectedPages();
    if (pages.has(pageNumber)) pages.delete(pageNumber);
    else pages.add(pageNumber);
    explicitEmpty = pages.size === 0;
    if (pages.size === pdf.count) {
      pagesInput.value = '';
      tab = 'range';
      rangeMode = 'custom';
      customRanges = [{ from: 1, to: pdf.count }];
      renderRangesList();
    } else {
      pagesInput.value = serializePages(pages);
      tab = 'pages';
    }
    changed();
    syncMode();
  }

  // Pages covered by the current range/page selection, used to highlight the preview.
  function selectedPages() {
    const pages = new Set<number>();
    const add = (from: number, to: number) => {
      for (let page = Math.max(1, from); page <= Math.min(pdf.count, to); page += 1) pages.add(page);
    };
    if (tab === 'pages') {
      if (explicitEmpty) return pages;
      const raw = pagesInput.value.trim();
      if (!raw) {
        add(1, pdf.count);
        return pages;
      }
      raw.split(',').forEach((part) => {
        const match = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
        if (!match) return;
        add(Number(match[1]), match[2] ? Number(match[2]) : Number(match[1]));
      });
      return pages;
    }
    const active = rangeMode === 'custom' ? customRanges : (computedFixedRanges() ?? []);
    active.forEach((range) => {
      if (validRange(range)) add(range.from, range.to);
    });
    return pages;
  }

  function syncPageHighlights() {
    const pages = selectedPages();
    pageList.querySelectorAll<HTMLElement>('[data-split-page]').forEach((node) => {
      const page = Number(node.dataset.splitPage);
      const selected = pages.has(page);
      node.classList.toggle('is-selected', selected);
      node.classList.toggle('is-outside', pages.size > 0 && !selected);
      if (node.classList.contains('is-clickable')) node.setAttribute('aria-pressed', String(selected));
    });
  }

  async function renderThumbnails() {
    if (rendering || closed) return;
    rendering = true;
    try {
      while (!closed) {
        const nextPage = [...pageList.querySelectorAll<HTMLElement>('[data-split-page]')]
          .map((el) => Number(el.dataset.splitPage))
          .find((n) => !thumbCache.has(n));
        if (!nextPage) break;
        const { canvas } = await pdf.render(nextPage, 180);
        if (closed) return;
        const url = canvas.toDataURL('image/jpeg', 0.8);
        canvas.width = canvas.height = 0;
        thumbCache.set(nextPage, url);
        document.querySelectorAll<HTMLElement>(`[data-split-page="${nextPage}"] .split-thumb-frame`).forEach((f) => {
          const img = document.createElement('img');
          img.alt = '';
          img.src = url;
          f.replaceChildren(img);
        });
      }
    } catch {
      // Preview rendering failures are non-fatal; form validation handles invalid inputs on submit.
    } finally {
      rendering = false;
    }
  }

  function renderPreview() {
    syncPageHighlights();
    void renderThumbnails();
  }

  function syncMode() {
    tabs.forEach((b) => b.setAttribute('aria-selected', String(b.dataset.splitTab === tab)));
    rangePanel.hidden = tab !== 'range';
    pagesPanel.hidden = tab !== 'pages';
    submodes.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.rangeMode === rangeMode)));
    const customActive = tab === 'range' && rangeMode === 'custom';
    const fixedActive = tab === 'range' && rangeMode === 'fixed';
    rangesBox.hidden = !customActive;
    addBtn.hidden = !customActive;
    rangesBox.querySelectorAll('input').forEach((inp) => (inp.disabled = !customActive));
    fixedWrap.hidden = !fixedActive;
    fixedInput.disabled = !fixedActive;
    pagesInput.disabled = tab !== 'pages';
    void renderPreview();
  }

  tabs.forEach((b) => {
    b.onclick = () => {
      tab = b.dataset.splitTab as 'range' | 'pages';
      if (tab === 'range') explicitEmpty = false;
      changed();
      syncMode();
    };
  });
  submodes.forEach((b) => {
    b.onclick = () => {
      rangeMode = b.dataset.rangeMode as 'custom' | 'fixed';
      changed();
      syncMode();
    };
  });
  addBtn.onclick = () => {
    const last = customRanges[customRanges.length - 1];
    const nextFrom = Number.isInteger(last?.to) ? Math.min(Math.max(1, last.to + 1), pdf.count) : 1;
    customRanges.push({ from: nextFrom, to: pdf.count });
    changed();
    renderRangesList();
    void renderPreview();
  };
  fixedInput.oninput = () => {
    changed();
    void renderPreview();
  };
  pagesInput.oninput = () => {
    explicitEmpty = false;
    changed();
    void renderPreview();
  };
  downloadSelect.onchange = () => changed();

  renderRangesList();
  renderPageList();
  syncMode();

  return {
    values(): { ranges?: SplitRange[]; pages?: string; mergeRanges: boolean } {
      const mergeRanges = downloadSelect.value === 'merged';
      if (tab === 'pages') {
        if (explicitEmpty) throw Error('empty');
        return { pages: pagesInput.value, mergeRanges };
      }
      if (rangeMode === 'fixed') {
        const ranges = computedFixedRanges();
        if (!ranges) throw Error('pages');
        return { ranges, mergeRanges };
      }
      if (!customRanges.every(validRange)) throw Error('pages');
      return { ranges: customRanges.map((r) => ({ ...r })), mergeRanges };
    },
    close() {
      closed = true;
      tabs.forEach((b) => (b.onclick = null));
      submodes.forEach((b) => (b.onclick = null));
      addBtn.onclick = fixedInput.oninput = pagesInput.oninput = downloadSelect.onchange = null;
      rangesBox.replaceChildren();
      pageList.replaceChildren();
      thumbCache.clear();
    },
  };
}
