import {
  MAX_SIGNATURES, resizeSignature, signatureRect, type PdfSignature, type SignatureCorner, type SignaturePosition,
} from './signature-layout.ts';
import { parsePageNumbers } from './files.ts';

type Drawing = {
  canvas: HTMLCanvasElement;
  handles: HTMLElement;
  thumbnail: HTMLCanvasElement;
  button: HTMLButtonElement;
  row: HTMLElement;
  range: HTMLInputElement;
  all: HTMLInputElement;
  pageList: HTMLElement;
  error: HTMLElement;
  signed: boolean;
  pages: Map<number, SignaturePosition>;
  removed: Map<number, SignaturePosition>;
  invalidPages: boolean;
  beforeEdit?: Map<number, SignaturePosition>;
  pageText: string;
  lastPosition: SignaturePosition;
};

const clamp = (v: number) => Math.max(0, Math.min(1, v));

// Preserve the user's other ranges when removing a page, including overlaps.
function withoutPage(text: string, page: number) {
  const range = (a: number, b: number) => a === b ? String(a) : a + '-' + b;
  return text.split(',').flatMap(part => {
    const [from, to = from] = part.split('-').map(Number);
    if (page < from || page > to) return [part.trim()];
    const parts = [];
    if (from < page) parts.push(range(from, page - 1));
    if (to > page) parts.push(range(page + 1, to));
    return parts;
  }).join(',');
}

export function createSignatures(
  count: number,
  de: boolean,
  navigate: (page: number) => void,
  changed: () => void,
) {
  const t = (german: string, english: string) => de ? german : english;
  const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const preview = el('preview');
  const pad = el<HTMLCanvasElement>('signature');
  const padContext = pad.getContext('2d')!;
  const list = el('sign-list');
  const entry = el<HTMLTemplateElement>('sign-entry');
  const useRange = count > 3;
  const hint = el('sign-hint');
  const padLabel = hint.textContent;
  const size = document.querySelector<HTMLInputElement>('[name=size]')!;
  const prev = el<HTMLButtonElement>('sign-prev');
  const next = el<HTMLButtonElement>('sign-next');
  const add = el<HTMLButtonElement>('sign-add');
  const remove = el<HTMLButtonElement>('sign-remove');
  const clear = el<HTMLButtonElement>('erase');
  const submit = document.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const fieldset = pad.closest('fieldset')!;
  const host = pad.ownerDocument.defaultView!;
  const drawings: Drawing[] = [];
  let current = 1;
  let pageWidth = 1;
  let pageHeight = 1;
  let drag: AbortController | undefined;

  // Track only the initiating pointer, including when it leaves the drawing pad.
  function onDrag(
    target: HTMLElement,
    start: (down: PointerEvent) => (move: PointerEvent) => void,
  ) {
    target.onpointerdown = (down) => {
      if (fieldset.disabled || down.button !== 0 || !down.isPrimary) return;
      down.preventDefault();
      drag?.abort();
      const controller = new host.AbortController();
      drag = controller;
      const options = { signal: controller.signal };
      const move = start(down);
      const stop = () => controller.abort();
      let last = down;
      host.addEventListener('pointermove', (e) => {
        if (e.pointerId !== down.pointerId) return;
        if (e.pointerType === 'mouse' && !(e.buttons & 1)) return stop();
        last = e;
        move(e);
      }, options);
      const end = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return;
        stop();
        if (e.type === 'pointerup' && (e.clientX !== last.clientX || e.clientY !== last.clientY)) {
          move(e);
        }
      };
      host.addEventListener('pointerup', end, options);
      host.addEventListener('pointercancel', end, options);
      host.addEventListener('blur', stop, options);
    };
  }

  function copyTo(target: HTMLCanvasElement, source: HTMLCanvasElement) {
    const ctx = target.getContext('2d')!;
    ctx.clearRect(0, 0, target.width, target.height);
    ctx.drawImage(source, 0, 0, target.width, target.height);
  }

  function place(drawing: Drawing) {
    const pos = drawing.pages.get(current);
    drawing.canvas.hidden = drawing.handles.hidden = !pos;
    if (!pos) return;
    const rect = signatureRect(pos, pageWidth, pageHeight, drawing.canvas);
    const style = {
      left: rect.left * 100 + '%', top: rect.top * 100 + '%', width: rect.width * 100 + '%',
    };
    Object.assign(drawing.canvas.style, style);
    Object.assign(drawing.handles.style, style);
  }

  function bindCorner(drawing: Drawing, corner: SignatureCorner) {
    const handle = document.createElement('span');
    handle.className = 'sign-handle';
    handle.dataset.corner = corner;
    drawing.handles.append(handle);
    onDrag(handle, down => {
      select(drawing);
      drawing.range.blur();
      const pos = drawing.pages.get(current)!;
      const initial = signatureRect(pos, pageWidth, pageHeight, drawing.canvas);
      const page = preview.getBoundingClientRect();
      let resized = false;
      return e => {
        const next = resizeSignature(initial, corner, page, e.pageX - down.pageX, e.pageY - down.pageY);
        if (pos.size === next.size) return;
        if (!resized) changed();
        resized = true;
        Object.assign(pos, next);
        place(drawing);
        syncSize();
      };
    });
  }

  function initialPosition(page: number, size = 0.28): SignaturePosition {
    const used = drawings.flatMap(d => d.pages.get(page) ?? []);
    const y = [0.5, 0.7, 0.3, 0.9, 0.1].find(v => used.every(p => Math.abs(p.y - v) > 0.12)) ?? 0.5;
    return { x: 0.5, y, size };
  }

  function toggleOnPage(d: Drawing) {
    if (!d.signed || preview.hidden) return;
    const position = d.pages.get(current);
    if (position) {
      d.removed.set(current, position);
      d.pages.delete(current);
      d.pageText = withoutPage(d.pageText, current);
      d.beforeEdit = undefined;
      if (active === d) active = drawings.find(other => other.pages.has(current));
      sync();
    } else {
      const previous = d.pageText.trim().replace(/,\s*$/, '');
      if (!d.pages.size && previous) {
        // A click can finish a trailing comma, but must not erase an invalid range.
        const parsed = parsePageNumbers(previous, count);
        if (!parsed.length) {
          d.range.focus();
          return;
        }
        setPages(d, parsed, true);
      }
      d.pageText = previous;
      if (!d.pages.has(current)) {
        d.pageText = previous ? previous + ',' + current : String(current);
        d.pages.set(current, d.removed.get(current) ?? initialPosition(current, d.lastPosition.size));
        d.removed.delete(current);
      }
      d.invalidPages = false;
      select(d);
    }
    changed();
    d.button.focus({ preventScroll: true });
  }

  function newDrawing(): Drawing | undefined {
    if (drawings.length >= MAX_SIGNATURES) return;
    // Each original doubles as its preview layer. Copies on other pages only
    // need placement data, even when a signature is used hundreds of times.
    const canvas = pad.cloneNode() as HTMLCanvasElement;
    canvas.removeAttribute('id');
    canvas.removeAttribute('aria-label');
    const handles = document.createElement('div');
    handles.className = 'signature-handles';
    handles.style.aspectRatio = canvas.width + ' / ' + canvas.height;
    handles.setAttribute('aria-hidden', 'true');
    const row = document.importNode(entry.content.firstElementChild!, true) as HTMLElement;
    const button = row.querySelector<HTMLButtonElement>('.sign-pick')!;
    const thumbnail = button.querySelector('canvas')!;
    const position = initialPosition(current);
    const drawing: Drawing = {
      canvas, handles, button, thumbnail, row, signed: false,
      removed: new Map(), invalidPages: false,
      range: row.querySelector('.sign-page-range')!,
      all: row.querySelector('.sign-all')!,
      pageList: row.querySelector('.sign-page-list')!,
      error: row.querySelector('.sign-page-error')!,
      pages: new Map([[current, position]]), pageText: String(current), lastPosition: position,
    };
    bindPages(drawing);
    for (const corner of ['nw', 'ne', 'sw', 'se'] as const) bindCorner(drawing, corner);
    drawings.push(drawing);
    canvas.className = 'signature-mark';
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'button');
    // Keep a pending range edit from navigating away before the click lands.
    button.onpointerdown = e => {
      if (e.button === 0 && document.activeElement?.matches('.sign-page-range')) e.preventDefault();
    };
    button.onclick = () => toggleOnPage(drawing);
    onDrag(canvas, down => {
      select(drawing);
      drawing.range.blur();
      const pos = drawing.pages.get(current)!;
      const initial = signatureRect(pos, pageWidth, pageHeight, canvas);
      const rect = preview.getBoundingClientRect();
      const startX = down.pageX;
      const startY = down.pageY;
      let moved = false;
      return e => {
        if (!moved) changed();
        moved = true;
        const left = initial.left + (e.pageX - startX) / rect.width;
        const top = initial.top + (e.pageY - startY) / rect.height;
        pos.x = initial.width < 1 ? clamp(left / (1 - initial.width)) : 0;
        pos.y = initial.height < 1 ? clamp(top / (1 - initial.height)) : 0;
        place(drawing);
      };
    });
    canvas.onkeydown = e => {
      if (fieldset.disabled) return;
      const step = e.shiftKey ? 0.05 : 0.01;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      if (!dx && !dy && e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      select(drawing);
      if (dx || dy) {
        const pos = drawing.pages.get(current)!;
        pos.x = clamp(pos.x + dx);
        pos.y = clamp(pos.y + dy);
        changed();
        place(drawing);
      }
    };
    list.append(row);
    preview.append(canvas, handles);
    return drawing;
  }

  let active = newDrawing();

  function discard(drawing: Drawing) {
    drawing.canvas.remove();
    drawing.handles.remove();
    drawing.row.remove();
    drawings.splice(drawings.indexOf(drawing), 1);
  }

  function select(drawing: Drawing) {
    if (active?.pages.size) active.beforeEdit = undefined;
    if (active && active !== drawing && !active.signed) discard(active);
    active = drawing;
    drawing.beforeEdit = undefined;
    sync();
  }

  function syncSize() {
    const pos = active?.pages.get(current);
    size.disabled = !pos;
    if (pos) size.value = String(Math.round(pos.size * 100));
    el('sign-size-value').textContent = pos ? size.value + '%' : '—';
  }

  function syncPages(d: Drawing, index: number, name: string) {
    const { row, range, all, pageList, error } = d;
    const suffix = index ? '-' + (index + 1) : '';
    row.setAttribute('aria-label', name);
    all.id = 'sign-all' + suffix;
    all.checked = d.pages.size === count;
    pageList.id = 'sign-page-list' + suffix;
    range.parentElement!.id = 'sign-range-field' + suffix;
    range.id = 'sign-page-range' + suffix;
    error.id = 'sign-page-error' + suffix;
    range.setAttribute('aria-label', t('Seiten für ', 'Pages for ') + name);
    range.setAttribute('aria-describedby', 'sign-range-hint ' + error.id);
    range.placeholder = !d.pages.size && !d.invalidPages
      ? t('Keine Seiten gewählt', 'No pages selected')
      : count >= 18 ? '1-3,6,8,9-18' : '1-2,4';
    if (range.value !== d.pageText) range.value = d.pageText;
    range.setAttribute('aria-invalid', String(d.invalidPages));
    error.hidden = !d.invalidPages;
    error.textContent = error.hidden ? '' : useRange && d.pageText.trim()
      ? t(`Gib Seiten oder Bereiche von 1 bis ${count} ein.`, `Enter page numbers or ranges from 1 to ${count}.`)
      : t('Wähle mindestens eine Seite aus.', 'Select at least one page.');
    for (const button of pageList.querySelectorAll('button')) {
      const page = Number(button.value);
      button.setAttribute('aria-pressed', String(d.pages.has(page)));
      button.setAttribute('aria-current', page === current ? 'page' : 'false');
    }
  }

  function sync() {
    prev.disabled = current <= 1;
    next.disabled = current >= count;
    const signedPages = new Set<number>();
    let total = 0;
    const full = drawings.length >= MAX_SIGNATURES;
    el('sign-title').textContent = full ? t('Unterschrift auswählen', 'Choose a signature') : t('Neue Unterschrift', 'New signature');
    drawings.forEach((drawing, index) => {
      const name = t('Unterschrift ', 'Signature ') + (index + 1);
      const selected = drawing === active;
      drawing.button.setAttribute('aria-label', name);
      const placed = drawing.signed && drawing.pages.has(current);
      drawing.button.setAttribute('aria-pressed', String(placed));
      drawing.button.querySelector('span')!.textContent = name;
      drawing.button.title = placed
        ? t(`Von Seite ${current} entfernen`, `Remove from page ${current}`)
        : t(`Auf Seite ${current} einfügen`, `Add to page ${current}`);
      drawing.button.disabled = !drawing.signed;
      syncPages(drawing, index, name);
      drawing.canvas.setAttribute('aria-label', name);
      drawing.canvas.setAttribute('aria-pressed', String(selected));
      if (selected) {
        drawing.canvas.id = 'mark';
        el('sign-title').textContent = name;
      } else drawing.canvas.removeAttribute('id');
      place(drawing);
      if (drawing.signed && drawing.pages.size) {
        total++;
        drawing.pages.forEach((_, page) => signedPages.add(page));
      }
    });
    if (active) copyTo(pad, active.canvas);
    else padContext.clearRect(0, 0, pad.width, pad.height);
    const locked = !active && full;
    hint.hidden = !!active?.signed;
    hint.textContent = locked ? t('Wähle unten eine Unterschrift', 'Choose a signature below') : padLabel;
    pad.setAttribute('aria-disabled', String(locked));
    remove.hidden = !active || drawings.length <= 1;
    clear.disabled = !active?.signed;
    add.hidden = full;
    add.disabled = full || (!!active && (!active.signed || !active.pages.size));
    el('sign-limit').hidden = !full;
    const missing = drawings.some(d => d.signed && d.invalidPages);
    syncSize();
    const summary = el('sign-summary');
    const n = signedPages.size;
    summary.hidden = !drawings.some(d => d.signed);
    summary.textContent = total === 0 ? t('Keine Seiten unterschrieben', 'No pages signed') : de
      ? total + (total === 1 ? ' Unterschrift auf ' : ' Unterschriften auf ') + n + (n === 1 ? ' Seite' : ' Seiten')
      : total + (total === 1 ? ' signature on ' : ' signatures on ') + n + (n === 1 ? ' page' : ' pages');
    submit.disabled = !total || missing;
  }

  function showPage(page: number, width: number, height: number) {
    drag?.abort();
    current = page;
    pageWidth = width;
    pageHeight = height;
    preview.style.setProperty('--page-ratio', String(width / height));
    if (!active?.pages.has(current)) {
      // Browsing a blank page consumes no slot. Keep the initial empty pad
      // available for choosing pages before drawing the first signature.
      if (active && !active.signed) discard(active);
      active = drawings.find(d => d.pages.has(current));
      if (!drawings.length) active = newDrawing();
    }
    sync();
  }

  onDrag(pad, down => {
    const drawing = active ?? newDrawing();
    if (!drawing) return () => {};
    active = drawing;
    changed();
    if (!drawing.signed) {
      drawing.signed = true;
      sync();
    }
    const rect = pad.getBoundingClientRect();
    const point = (e: PointerEvent) => [
      (e.clientX - rect.left) * pad.width / rect.width,
      (e.clientY - rect.top) * pad.height / rect.height,
    ] as const;
    let previous = point(down);
    const draw = (e: PointerEvent) => {
      padContext.lineWidth = 5;
      padContext.lineCap = 'round';
      padContext.beginPath();
      padContext.moveTo(...previous);
      previous = point(e);
      padContext.lineTo(...previous);
      padContext.stroke();
      copyTo(drawing.canvas, pad);
      copyTo(drawing.thumbnail, pad);
    };
    draw(down);
    return draw;
  });

  prev.onclick = () => navigate(current - 1);
  next.onclick = () => navigate(current + 1);
  add.onclick = () => {
    const drawing = newDrawing();
    if (drawing) select(drawing);
  };
  remove.onclick = () => {
    if (!active || drawings.length <= 1) return;
    drag?.abort();
    changed();
    discard(active);
    active = drawings.find(d => d.pages.has(current));
    sync();
  };
  clear.onclick = () => {
    if (!active) return;
    drag?.abort();
    changed();
    active.signed = false;
    active.canvas.getContext('2d')!.clearRect(0, 0, pad.width, pad.height);
    copyTo(active.thumbnail, active.canvas);
    sync();
  };
  size.oninput = () => {
    const pos = active?.pages.get(current);
    if (!active || !pos) return;
    pos.size = size.valueAsNumber / 100;
    changed();
    syncSize();
    place(active);
  };

  function showSelection(d: Drawing) {
    const first = d.pages.keys().next().value;
    if (first && !d.pages.has(current)) {
      if (active && active !== d && !active.signed) discard(active);
      active = d;
      navigate(first);
    } else select(d);
  }

  function setPages(d: Drawing, selected: number[], editing = false) {
    changed();
    d.invalidPages = !selected.length;
    if (!useRange) d.pageText = selected.join(',');
    const previous = d.beforeEdit ?? d.pages;
    const here = previous.get(current) ?? d.lastPosition;
    d.lastPosition = here;
    d.pages = new Map(selected.map(page => [page, previous.get(page) ?? d.removed.get(page) ?? { ...here }]));
    if (editing) return sync();
    d.beforeEdit = undefined;
    showSelection(d);
  }

  function bindPages(d: Drawing) {
    const {range, all, pageList} = d;
    pageList.hidden = useRange;
    range.parentElement!.hidden = !useRange;
    range.disabled = !useRange;
    all.closest('label')!.hidden = count === 1;
    all.onchange = () => {
      d.pageText = all.checked ? '1-' + count : String(current);
      setPages(d, all.checked ? Array.from({ length: count }, (_, i) => i + 1) : [current]);
    };
    if (useRange) {
      range.oninput = () => {
        d.beforeEdit ??= d.pages;
        d.pageText = range.value;
        setPages(d, parsePageNumbers(range.value, count), true);
      };
      range.onblur = e => {
        if (!d.beforeEdit || !d.pages.size) return;
        d.beforeEdit = undefined;
        if (!e.relatedTarget) showSelection(d);
      };
      range.onkeydown = e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (d.pages.size) range.blur();
      };
      return;
    }
    for (let page = 1; page <= count; page++) {
      const button = document.createElement('button');
      button.type = 'button';
      button.value = button.textContent = String(page);
      button.setAttribute('aria-label', t('Seite ', 'Page ') + page);
      button.onclick = () => {
        const chosen = new Set(d.pages.keys());
        if (!chosen.delete(page)) chosen.add(page);
        setPages(d, [...chosen]);
      };
      pageList.append(button);
    }
  }

  el('sign-range-hint').hidden = !useRange;
  el('sign-range-hint').textContent = t('z. B. ', 'e.g. ') + '1,2,3 · 1-' + Math.min(count, 5) + ' · ' + (count >= 18 ? '1-3,6,8,9-18' : '1-2,4');

  return {
    showPage,
    async values(): Promise<PdfSignature[]> {
      drag?.abort();
      const signatures: PdfSignature[] = [];
      for (const drawing of drawings) {
        if (!drawing.signed) continue;
        if (drawing.invalidPages) throw Error('pages');
        if (!drawing.pages.size) continue;
        const blob = await new Promise<Blob>((resolve, reject) =>
          drawing.canvas.toBlob(b => b ? resolve(b) : reject(Error('stamp'))),
        );
        signatures.push({
          png: new Uint8Array(await blob.arrayBuffer()),
          placements: Array.from(drawing.pages, ([page, pos]) => ({ page, ...pos })),
        });
      }
      if (!signatures.length) throw Error('stamp');
      return signatures;
    },
    close() {
      drag?.abort();
      for (const drawing of [...drawings]) discard(drawing);
      padContext.clearRect(0, 0, pad.width, pad.height);
      list.replaceChildren();
      hint.textContent = padLabel;
      pad.onpointerdown = prev.onclick = next.onclick = add.onclick = remove.onclick = clear.onclick = null;
      size.oninput = null;
    },
  };
}
