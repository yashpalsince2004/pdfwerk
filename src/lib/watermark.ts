import { validateUpload } from './files.ts';
import { resolveWatermarkFont } from './fonts.ts';
import type { WatermarkOptions } from './operations';
import type { openPdf } from './raster';

type Renderer = Awaited<ReturnType<typeof openPdf>>;

export type WmOutput = { url: string; filename: string; status: string };

type WmState = {
  tab: 'text' | 'image';
  text: string;
  font: string;
  size: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string;
  imageName: string;
  imageBytes: Uint8Array | null;
  imageUrl: string;
  position: number;
  mosaic: boolean;
  opacity: string;
  rotation: string;
  fromPage: string;
  toPage: string;
  layer: 'over' | 'under';
};

type PdfEntry = {
  file: File;
  pdf: Renderer;
  thumbs: Map<number, { url: string; width: number; height: number }>;
  state: WmState;
  output: WmOutput | null;
};

/**
 * Interactive Watermark workspace: multi-PDF selector and '+' uploader on the left
 * with live per-PDF page previews, and per-PDF formatting/watermark/download options on the right.
 */
export function createWatermark(
  initialPdf: Renderer,
  initialFile: File,
  de: boolean,
  onSyncOutput: (output: WmOutput | null) => void,
  onProcessIndex: (index: number) => void,
  onEmpty: () => void,
  onError: (error: unknown) => void,
) {
  const t = (german: string, english: string) => (de ? german : english);
  const pane = document.querySelector<HTMLElement>('.wm-pane')!;
  const addBtn = document.querySelector<HTMLButtonElement>('#wm-add')!;
  const addInput = document.querySelector<HTMLInputElement>('#wm-add-input')!;
  const countBadge = document.querySelector<HTMLElement>('#wm-count')!;
  const fileWrap = document.querySelector<HTMLElement>('#wm-file-wrap')!;
  const fileBtn = document.querySelector<HTMLButtonElement>('#wm-file-btn')!;
  const fileMenu = document.querySelector<HTMLElement>('#wm-file-menu')!;
  const filenameEl = document.querySelector<HTMLElement>('#wm-filename')!;
  const pageCountEl = document.querySelector<HTMLElement>('#wm-page-count')!;
  const clearBtn = document.querySelector<HTMLButtonElement>('#wm-clear')!;
  const pagesGrid = document.querySelector<HTMLElement>('#wm-pages')!;
  const pdfList = document.querySelector<HTMLUListElement>('#wm-pdf-list')!;
  const tabs = document.querySelectorAll<HTMLButtonElement>('[data-wm-tab]');
  const textPanel = document.querySelector<HTMLElement>('#wm-text-panel')!;
  const imagePanel = document.querySelector<HTMLElement>('#wm-image-panel')!;
  const textInput = document.querySelector<HTMLInputElement>('#wm-text')!;
  const fontWrap = document.querySelector<HTMLElement>('#wm-font-wrap')!;
  const fontBtn = document.querySelector<HTMLButtonElement>('#wm-font-btn')!;
  const fontLabel = document.querySelector<HTMLElement>('#wm-font-label')!;
  const fontMenu = document.querySelector<HTMLElement>('#wm-font-menu')!;
  const fontOptions = document.querySelectorAll<HTMLButtonElement>('[data-wm-font]');
  const sizeSelect = document.querySelector<HTMLSelectElement>('#wm-size')!;
  const boldBtn = document.querySelector<HTMLButtonElement>('#wm-bold')!;
  const italicBtn = document.querySelector<HTMLButtonElement>('#wm-italic')!;
  const underlineBtn = document.querySelector<HTMLButtonElement>('#wm-underline')!;
  const colorInput = document.querySelector<HTMLInputElement>('#wm-color')!;
  const colorSwatch = document.querySelector<HTMLElement>('#wm-color-swatch')!;
  const imageInput = document.querySelector<HTMLInputElement>('#wm-image-input')!;
  const imageBtn = document.querySelector<HTMLButtonElement>('#wm-image-btn')!;
  const imageInfo = document.querySelector<HTMLElement>('#wm-image-info')!;
  const imageThumb = document.querySelector<HTMLImageElement>('#wm-image-thumb')!;
  const imageNameEl = document.querySelector<HTMLElement>('#wm-image-name')!;
  const posButtons = document.querySelectorAll<HTMLButtonElement>('[data-wm-pos]');
  const mosaicCheck = document.querySelector<HTMLInputElement>('#wm-mosaic')!;
  const opacitySelect = document.querySelector<HTMLSelectElement>('#wm-opacity')!;
  const rotationSelect = document.querySelector<HTMLSelectElement>('#wm-rotation')!;
  const fromInput = document.querySelector<HTMLInputElement>('#wm-from')!;
  const toInput = document.querySelector<HTMLInputElement>('#wm-to')!;
  const layerButtons = document.querySelectorAll<HTMLButtonElement>('[data-wm-layer]');
  const submitBtn = document.querySelector<HTMLButtonElement>('#wm-submit')!;

  function defaultState(pageCount: number): WmState {
    return {
      tab: 'text',
      text: 'PDFWerk',
      font: 'arial',
      size: '36',
      bold: false,
      italic: false,
      underline: false,
      color: '#141416',
      imageName: '',
      imageBytes: null,
      imageUrl: '',
      position: 4,
      mosaic: false,
      opacity: '1',
      rotation: '0',
      fromPage: '1',
      toPage: String(pageCount),
      layer: 'over',
    };
  }

  const entries: PdfEntry[] = [
    {
      file: initialFile,
      pdf: initialPdf,
      thumbs: new Map(),
      state: defaultState(initialPdf.count),
      output: null,
    },
  ];
  let activeIndex = 0;
  let revealed = 0;
  const revealStep = 20;
  let closed = false;
  let rendering = false;
  let adding = false;

  const active = () => entries[activeIndex];

  function clearEntryOutput(entry: PdfEntry) {
    if (!entry.output) return;
    URL.revokeObjectURL(entry.output.url);
    entry.output = null;
  }

  function saveActiveState() {
    const s = active().state;
    s.text = textInput.value;
    s.size = sizeSelect.value;
    s.color = colorInput.value;
    s.opacity = opacitySelect.value;
    s.rotation = rotationSelect.value;
    s.fromPage = fromInput.value;
    s.toPage = toInput.value;
  }

  function applyEntryState(entry: PdfEntry) {
    const { state: s, pdf } = entry;
    textInput.value = s.text;
    sizeSelect.value = s.size;
    colorInput.value = s.color;
    opacitySelect.value = s.opacity;
    rotationSelect.value = s.rotation;
    fromInput.min = '1';
    fromInput.max = String(pdf.count);
    fromInput.value = s.fromPage;
    toInput.min = '1';
    toInput.max = String(pdf.count);
    toInput.value = s.toPage;
    if (s.imageUrl) {
      imageThumb.src = s.imageUrl;
      imageNameEl.textContent = s.imageName;
      imageInfo.hidden = false;
    } else {
      imageThumb.removeAttribute('src');
      imageNameEl.textContent = '';
      imageInfo.hidden = true;
    }
  }

  function validRange(from: number, to: number, count: number) {
    return Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to <= count && to >= from;
  }

  function pageRange() {
    const count = active().pdf.count;
    const from = fromInput.valueAsNumber;
    const to = toInput.valueAsNumber;
    return validRange(from, to, count) ? { from, to } : null;
  }

  function createPreviewMark(pageW: number) {
    const s = active().state;
    const el = document.createElement('span');
    el.className = 'wm-mark';
    const opacity = Number(opacitySelect.value) || 1;
    const rot = Number(rotationSelect.value) || 0;
    el.style.opacity = String(s.layer === 'under' ? Math.min(opacity, 0.55) : opacity);
    el.style.setProperty('--wm-rot', `${rot}deg`);
    if (s.tab === 'image') {
      if (!s.imageUrl) return null;
      const img = document.createElement('img');
      img.alt = '';
      img.src = s.imageUrl;
      el.classList.add('is-image');
      if (s.mosaic) el.classList.add('is-mosaic');
      el.append(img);
      return el;
    }
    const label = textInput.value.trim();
    if (!label) return null;
    const pt = Number(sizeSelect.value) || 36;
    const ratio = (pt * (s.mosaic ? 0.7 : 1)) / (pageW || 600);
    el.textContent = label;
    el.style.fontFamily = resolveWatermarkFont(s.font).css;
    el.style.fontWeight = s.bold ? '700' : '400';
    el.style.fontStyle = s.italic ? 'italic' : 'normal';
    el.style.textDecoration = s.underline ? 'underline' : 'none';
    el.style.color = colorInput.value;
    el.style.fontSize = `max(6px, calc(${(ratio * 100).toFixed(4)}cqw))`;
    return el;
  }

  function syncPreview() {
    const s = active().state;
    const range = pageRange();
    const cols = ['18%', '50%', '82%'];
    const rows = ['18%', '50%', '82%'];
    pagesGrid.querySelectorAll<HTMLElement>('.wm-page').forEach((card) => {
      const pageNum = Number(card.dataset.wmPage);
      const activePage = Boolean(range && pageNum >= range.from && pageNum <= range.to);
      card.classList.toggle('is-outside', !activePage);
      const overlay = card.querySelector<HTMLElement>('.wm-overlay');
      if (!overlay) return;
      overlay.classList.toggle('is-under', s.layer === 'under');
      overlay.replaceChildren();
      if (!activePage) return;
      const pageW = Number(card.dataset.pageW) || 600;
      const slots = s.mosaic
        ? [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => [c, r] as const))
        : [[s.position % 3, Math.floor(s.position / 3)] as const];
      for (const [c, r] of slots) {
        const mark = createPreviewMark(pageW);
        if (!mark) continue;
        mark.style.left = cols[c];
        mark.style.top = rows[r];
        overlay.append(mark);
      }
    });
  }

  function syncControls() {
    const s = active().state;
    tabs.forEach((b) => b.setAttribute('aria-selected', String(b.dataset.wmTab === s.tab)));
    textPanel.hidden = s.tab !== 'text';
    imagePanel.hidden = s.tab !== 'image';
    const fontEntry = resolveWatermarkFont(s.font);
    fontLabel.textContent = fontEntry.label;
    fontLabel.style.fontFamily = fontEntry.css;
    fontOptions.forEach((opt) => opt.setAttribute('aria-selected', String(opt.dataset.wmFont === s.font)));
    boldBtn.setAttribute('aria-pressed', String(s.bold));
    italicBtn.setAttribute('aria-pressed', String(s.italic));
    underlineBtn.setAttribute('aria-pressed', String(s.underline));
    colorSwatch.style.background = colorInput.value;
    posButtons.forEach((b) => {
      const activePos = !s.mosaic && Number(b.dataset.wmPos) === s.position;
      b.setAttribute('aria-pressed', String(activePos));
    });
    mosaicCheck.checked = s.mosaic;
    layerButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.wmLayer === s.layer)));
    const missingImg = s.tab === 'image' && !s.imageBytes;
    submitBtn.disabled = missingImg;
    const rowApply = pdfList.querySelectorAll<HTMLButtonElement>('.wm-pdf-apply')[activeIndex];
    if (rowApply) rowApply.disabled = missingImg;
    syncPreview();
  }

  function syncFileBar() {
    const entry = active();
    countBadge.textContent = String(entries.length);
    filenameEl.textContent = entry.file.name;
    filenameEl.title = entry.file.name;
    pageCountEl.textContent = `${entry.pdf.count} ${entry.pdf.count === 1 ? t('Seite', 'page') : t('Seiten', 'pages')}`;
    fileMenu.replaceChildren(
      ...entries.map((item, idx) => {
        const opt = document.createElement('button');
        opt.type = 'button';
        opt.setAttribute('role', 'option');
        opt.dataset.wmFile = String(idx);
        opt.setAttribute('aria-selected', String(idx === activeIndex));
        const span = document.createElement('span');
        span.textContent = item.file.name;
        span.title = item.file.name;
        opt.append(span);
        opt.onclick = () => selectEntry(idx);
        return opt;
      }),
    );

    pdfList.hidden = entries.length < 2;
    pdfList.replaceChildren(
      ...entries.map((item, idx) => {
        const li = document.createElement('li');
        li.className = 'wm-pdf-item';
        li.dataset.wmItem = String(idx);
        li.dataset.active = String(idx === activeIndex);

        const nameBtn = document.createElement('button');
        nameBtn.type = 'button';
        nameBtn.className = 'wm-pdf-name';
        nameBtn.textContent = item.file.name;
        nameBtn.title = item.file.name;
        nameBtn.onclick = () => selectEntry(idx);

        const actions = document.createElement('div');
        actions.className = 'wm-pdf-actions';

        const applyBtn = document.createElement('button');
        applyBtn.type = 'button';
        applyBtn.className = 'wm-pdf-apply';
        applyBtn.textContent = t('Wasserzeichen hinzufügen', 'Add watermark');
        applyBtn.disabled = item.state.tab === 'image' && !item.state.imageBytes;
        applyBtn.onclick = () => onProcessIndex(idx);

        const dlLink = document.createElement('a');
        dlLink.className = 'wm-pdf-dl';
        dlLink.textContent = t('Herunterladen', 'Download');
        if (item.output) {
          dlLink.href = item.output.url;
          dlLink.download = item.output.filename;
        } else {
          dlLink.hidden = true;
        }

        actions.append(applyBtn, dlLink);
        li.append(nameBtn, actions);
        return li;
      }),
    );
  }

  function pageNode(pageNum: number) {
    const card = document.createElement('div');
    card.className = 'wm-page';
    card.dataset.wmPage = String(pageNum);
    const cached = active().thumbs.get(pageNum);
    card.dataset.pageW = String(cached?.width ?? 600);

    const frame = document.createElement('div');
    frame.className = 'wm-page-frame';
    if (cached) {
      frame.style.aspectRatio = `${cached.width} / ${cached.height}`;
      const img = document.createElement('img');
      img.alt = '';
      img.src = cached.url;
      frame.append(img);
    }
    const overlay = document.createElement('div');
    overlay.className = 'wm-overlay';
    frame.append(overlay);

    const num = document.createElement('span');
    num.className = 'wm-page-num';
    num.textContent = String(pageNum);
    card.append(frame, num);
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
    const count = active().pdf.count;
    const start = revealed;
    revealed = Math.min(count, revealed + revealStep);
    if (start === 0) pagesGrid.replaceChildren();
    else pagesGrid.querySelector('.split-more')?.remove();
    const frag = document.createDocumentFragment();
    for (let i = start; i < revealed; i++) frag.append(pageNode(i + 1));
    pagesGrid.append(frag);
    if (revealed < count) pagesGrid.append(moreButton());
    syncPreview();
    void renderThumbnails();
  }

  async function renderThumbnails() {
    if (rendering || closed) return;
    rendering = true;
    try {
      while (!closed) {
        const entry = active();
        const next = [...pagesGrid.querySelectorAll<HTMLElement>('.wm-page')]
          .map((el) => Number(el.dataset.wmPage))
          .find((n) => !entry.thumbs.has(n));
        if (!next) break;
        const { canvas, width, height } = await entry.pdf.render(next, 320);
        const url = canvas.toDataURL('image/jpeg', 0.8);
        canvas.width = canvas.height = 0;
        entry.thumbs.set(next, { url, width, height });
        if (closed || active() !== entry) continue;
        const card = pagesGrid.querySelector<HTMLElement>(`.wm-page[data-wm-page="${next}"]`);
        const frame = card?.querySelector<HTMLElement>('.wm-page-frame');
        const overlay = card?.querySelector<HTMLElement>('.wm-overlay');
        if (card && frame && overlay) {
          card.dataset.pageW = String(width);
          frame.style.aspectRatio = `${width} / ${height}`;
          const img = document.createElement('img');
          img.alt = '';
          img.src = url;
          frame.replaceChildren(img, overlay);
          syncPreview();
        }
      }
    } catch {
      // Non-fatal preview error; submit still runs full validation.
    } finally {
      rendering = false;
    }
  }

  const dropdowns: { wrap: HTMLElement; btn: HTMLButtonElement; menu: HTMLElement }[] = [];
  function setDropdown(btn: HTMLButtonElement, menu: HTMLElement, open: boolean) {
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
  }
  function closeDropdowns(except?: HTMLElement) {
    for (const d of dropdowns) {
      if (d.menu !== except) setDropdown(d.btn, d.menu, false);
    }
  }
  function bindDropdown(wrap: HTMLElement, btn: HTMLButtonElement, menu: HTMLElement) {
    dropdowns.push({ wrap, btn, menu });
    btn.onclick = () => {
      const opening = menu.hidden;
      closeDropdowns(menu);
      setDropdown(btn, menu, opening);
    };
  }

  function selectEntry(index: number) {
    if (index < 0 || index >= entries.length) return;
    setDropdown(fileBtn, fileMenu, false);
    if (index === activeIndex) return;
    saveActiveState();
    activeIndex = index;
    applyEntryState(active());
    syncFileBar();
    onSyncOutput(active().output);
    revealed = 0;
    revealMore();
    syncControls();
  }

  async function addFiles(batch: File[]) {
    if (!batch.length || adding || closed) return;
    adding = true;
    addBtn.disabled = true;
    try {
      const { openPdf } = await import('./raster');
      for (const file of batch) {
        await validateUpload(file, false);
        const opened = await openPdf(file);
        if (closed) {
          await opened.close();
          return;
        }
        entries.push({
          file,
          pdf: opened,
          thumbs: new Map(),
          state: defaultState(opened.count),
          output: null,
        });
      }
      syncFileBar();
    } catch (error) {
      onError(error);
    } finally {
      adding = false;
      addBtn.disabled = false;
    }
  }

  const update = () => {
    saveActiveState();
    clearEntryOutput(active());
    syncFileBar();
    onSyncOutput(null);
    syncControls();
  };

  const onDocClick = (e: MouseEvent) => {
    for (const d of dropdowns) {
      if (!d.menu.hidden && !d.wrap.contains(e.target as Node)) setDropdown(d.btn, d.menu, false);
    }
  };
  const onDocKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    for (const d of dropdowns) {
      if (!d.menu.hidden) {
        setDropdown(d.btn, d.menu, false);
        d.btn.focus();
      }
    }
  };
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onDocKey);

  bindDropdown(fileWrap, fileBtn, fileMenu);
  bindDropdown(fontWrap, fontBtn, fontMenu);

  addBtn.onclick = () => addInput.click();
  addInput.onchange = () => {
    const batch = addInput.files ? Array.from(addInput.files) : [];
    addInput.value = '';
    void addFiles(batch);
  };
  pane.ondragover = (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    pane.classList.add('is-file-drop');
  };
  pane.ondragleave = (e) => {
    if (!pane.contains(e.relatedTarget as Node | null)) pane.classList.remove('is-file-drop');
  };
  pane.ondrop = (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    pane.classList.remove('is-file-drop');
    void addFiles(Array.from(e.dataTransfer.files));
  };

  clearBtn.onclick = () => {
    if (entries.length <= 1) return onEmpty();
    const [removed] = entries.splice(activeIndex, 1);
    clearEntryOutput(removed);
    if (removed.state.imageUrl) URL.revokeObjectURL(removed.state.imageUrl);
    if (removed.pdf !== initialPdf) void removed.pdf.close().catch(() => {});
    activeIndex = Math.min(activeIndex, entries.length - 1);
    applyEntryState(active());
    syncFileBar();
    onSyncOutput(active().output);
    revealed = 0;
    revealMore();
    syncControls();
  };

  tabs.forEach((b) => {
    b.onclick = () => {
      active().state.tab = b.dataset.wmTab as 'text' | 'image';
      closeDropdowns();
      update();
    };
  });
  textInput.oninput = update;
  fontOptions.forEach((opt) => {
    opt.onclick = () => {
      active().state.font = opt.dataset.wmFont ?? 'arial';
      setDropdown(fontBtn, fontMenu, false);
      update();
      fontBtn.focus();
    };
  });
  sizeSelect.onchange = update;
  boldBtn.onclick = () => {
    active().state.bold = !active().state.bold;
    update();
  };
  italicBtn.onclick = () => {
    active().state.italic = !active().state.italic;
    update();
  };
  underlineBtn.onclick = () => {
    active().state.underline = !active().state.underline;
    update();
  };
  colorInput.oninput = update;
  imageBtn.onclick = () => imageInput.click();
  imageInput.onchange = async () => {
    const picked = imageInput.files?.[0];
    imageInput.value = '';
    if (!picked) return;
    try {
      await validateUpload(picked, true);
      const s = active().state;
      s.imageBytes = new Uint8Array(await picked.arrayBuffer());
      if (s.imageUrl) URL.revokeObjectURL(s.imageUrl);
      s.imageUrl = URL.createObjectURL(picked);
      s.imageName = picked.name;
      imageThumb.src = s.imageUrl;
      imageNameEl.textContent = picked.name;
      imageInfo.hidden = false;
      update();
    } catch (error) {
      onError(error);
    }
  };
  posButtons.forEach((b) => {
    b.onclick = () => {
      const s = active().state;
      s.position = Number(b.dataset.wmPos);
      s.mosaic = false;
      update();
    };
  });
  mosaicCheck.onchange = () => {
    active().state.mosaic = mosaicCheck.checked;
    update();
  };
  opacitySelect.onchange = update;
  rotationSelect.onchange = update;
  fromInput.oninput = update;
  toInput.oninput = update;
  layerButtons.forEach((b) => {
    b.onclick = () => {
      active().state.layer = b.dataset.wmLayer as 'over' | 'under';
      update();
    };
  });

  function buildOptions(entry: PdfEntry): WatermarkOptions {
    const s = entry.state;
    const from = Number(s.fromPage);
    const to = Number(s.toPage);
    if (!s.fromPage.trim() || !s.toPage.trim() || !validRange(from, to, entry.pdf.count)) {
      throw Error('pages');
    }
    const common = {
      position: s.position,
      mosaic: s.mosaic,
      opacity: Number(s.opacity),
      rotation: Number(s.rotation),
      fromPage: from,
      toPage: to,
      layer: s.layer,
    };
    if (s.tab === 'image') {
      if (!s.imageBytes) throw Error('wmImage');
      return { kind: 'image', image: s.imageBytes, ...common };
    }
    if (!s.text.trim()) throw Error('text');
    return {
      kind: 'text',
      text: s.text,
      font: s.font,
      size: Number(s.size),
      bold: s.bold,
      italic: s.italic,
      underline: s.underline,
      color: s.color,
      ...common,
    };
  }

  applyEntryState(active());
  syncFileBar();
  revealMore();
  syncControls();

  return {
    activeIndex: () => activeIndex,
    entryAt(index: number) {
      saveActiveState();
      const entry = entries[index];
      if (!entry) throw Error('empty');
      try {
        return { file: entry.file, options: buildOptions(entry) };
      } catch (error) {
        if (index !== activeIndex) selectEntry(index);
        throw error;
      }
    },
    setOutput(index: number, data: Uint8Array, status: string) {
      const entry = entries[index];
      if (!entry) return;
      clearEntryOutput(entry);
      const clean = entry.file.name.replace(/^.*[\\/]/, '');
      const filename = entries.length > 1 && clean ? 'PDFWerk-' + clean : 'PDFWerk-watermark.pdf';
      const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: 'application/pdf' }));
      entry.output = { url, filename, status };
      syncFileBar();
      if (index === activeIndex) onSyncOutput(entry.output);
    },
    close() {
      closed = true;
      for (const entry of entries) {
        clearEntryOutput(entry);
        if (entry.state.imageUrl) URL.revokeObjectURL(entry.state.imageUrl);
        if (entry.pdf !== initialPdf) void entry.pdf.close().catch(() => {});
        entry.thumbs.clear();
      }
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onDocKey);
      addBtn.onclick = addInput.onchange = fileBtn.onclick = fontBtn.onclick = clearBtn.onclick = null;
      pane.ondragover = pane.ondragleave = pane.ondrop = null;
      tabs.forEach((b) => (b.onclick = null));
      textInput.oninput = sizeSelect.onchange = null;
      fontOptions.forEach((opt) => (opt.onclick = null));
      boldBtn.onclick = italicBtn.onclick = underlineBtn.onclick = null;
      colorInput.oninput = imageBtn.onclick = imageInput.onchange = null;
      posButtons.forEach((b) => (b.onclick = null));
      mosaicCheck.onchange = opacitySelect.onchange = rotationSelect.onchange = null;
      fromInput.oninput = toInput.oninput = null;
      layerButtons.forEach((b) => (b.onclick = null));
      pdfList.replaceChildren();
      fileMenu.replaceChildren();
      pagesGrid.replaceChildren();
    },
  };
}
