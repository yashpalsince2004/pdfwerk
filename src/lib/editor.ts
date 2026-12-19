import { validateUpload } from './files.ts';
import { organize } from './organizer.ts';
import { createSplitter } from './splitter.ts';
import { createMerger } from './merger.ts';
import { createWatermark, type WmOutput } from './watermark.ts';
import { createPasswordFields } from './password-fields.ts';
import { createPdfPreview } from './preview.ts';
import { createNup } from './nup.ts';
import { createCrop } from './crop.ts';
import { createSignatures } from './signatures.ts';
import type { openPdf } from './raster';
import type { Settings } from './operations';

// Start behind the action even when the status wraps or the panel has scrolled.
function revealDownload(
  link: HTMLAnchorElement,
  action: HTMLElement,
  { status, focus = true }: { status?: HTMLElement; focus?: boolean } = {},
) {
  const reduced = link.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  for (const animation of link.getAnimations?.() ?? []) animation.cancel();
  for (const animation of status?.getAnimations?.() ?? []) animation.cancel();
  if (focus) {
    link.focus({ preventScroll: true });
    link.scrollIntoView?.({ block: 'nearest', behavior: reduced ? 'instant' : 'smooth' });
  }
  if (reduced || !link.animate) return;

  const from = action.getBoundingClientRect();
  const to = link.getBoundingClientRect();
  const dy = from.top + (from.height - to.height) / 2 - to.top;
  link.animate([
    { transform: `translateY(${dy}px) scale(.95, .8)` },
    { transform: 'none' },
  ], { duration: 460, easing: 'cubic-bezier(.34, .12, .2, 1)' });
  status?.animate?.([{ opacity: 0 }, { opacity: 1 }], {
    delay: 235, duration: 210, fill: 'backwards', easing: 'ease-out',
  });
}

export function initializeEditor() {
let disposed = false;
const form = document.querySelector('form')!;
if (form.dataset.ready) return;
form.dataset.ready = '1';
const de = document.documentElement.lang === 'de';
const t = (german: string, english: string) => (de ? german : english);
const fieldset = form.querySelector('fieldset')!;
const editor = document.querySelector<HTMLElement>('.editor')!;
const id = document.querySelector<HTMLElement>('[data-tool]')!.dataset.tool!;
const picker = document.querySelector<HTMLInputElement>('#picker')!;
const drop = document.querySelector<HTMLElement>('#drop')!;
const list = document.querySelector('#files')!;
const settings = document.querySelector<HTMLElement>('#settings')!;
const result = document.querySelector<HTMLAnchorElement>('#save')!;
const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const message = document.querySelector<HTMLElement>('#message')!;
const passwords = id === 'protect' ? createPasswordFields(form, submit, de) : undefined;
if (passwords) {
  form.querySelector<HTMLButtonElement>('#protect-replace')!.onclick = () => picker.click();
}
const footer = document.querySelector<HTMLElement>('footer');
const preview = document.querySelector<HTMLElement>('#preview');
const mark = document.querySelector<HTMLCanvasElement>('#mark');
const page = document.querySelector<HTMLCanvasElement>('#page');
const standardPdf = !['merge', 'fromjpg', 'split', 'organize', 'watermark', 'nup', 'crop', 'text', 'sign'].includes(id);
const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
const files: File[] = [];
const kb = (size: number) =>
  (size / 1024).toLocaleString(de ? 'de-DE' : 'en-US', { maximumFractionDigits: 1 }) + ' KB';
const doneMessage = (size: number) => t('Fertig! ', 'Done! ') + kb(size);
let placement = { left: 0, top: 0, width: 0, height: 0 };
const errors: Record<string, string> = {
  single: t('Bitte wähle nur eine PDF aus.', 'Choose one PDF at a time.'),
  noPages: t('Diese PDF enthält keine Seiten.', 'This PDF has no pages.'),
  zeroBytes: t(
    'Die Datei ist leer. Bitte wähle eine andere Datei.',
    'This file is empty. Choose a different file.',
  ),
  encrypted: t(
    'Diese PDF ist passwortgeschützt. Bitte wähle eine entsperrte Kopie.',
    'This PDF is password protected. Choose an unlocked copy.',
  ),
  watermarkChars: t(
    'Der Text lässt sich nicht darstellen. Versuche andere Zeichen.',
    'Unable to render this watermark. Try different characters.',
  ),
  merge: t('Bitte wähle mindestens zwei PDFs.', 'Choose at least two PDFs.'),
  empty: t('Mindestens eine Seite muss übrig bleiben.', 'Leave at least one page.'),
  pages: t('Prüfe die Seitenzahlen und Bereiche.', 'Check your page numbers and ranges.'),
  nupMargin: t(
    'Rand und Abstand sind zu groß für das gewählte Papierformat.',
    'Margin and gap are too large for the selected paper size.',
  ),
  crop: t(
    'Der Zuschnitt ist zu klein oder ungültig. Ziehe die Punkte weiter nach innen.',
    'The crop area is too small or invalid. Drag the handles further inward.',
  ),
  resize: t(
    'Bitte gib gültige Maße für Breite und Höhe ein.',
    'Enter a valid width and height.',
  ),
  stamp: t('Bitte unterschreibe im weißen Feld.', 'Please sign in the white area.'),
  wmImage: t('Bitte wähle ein Wasserzeichen-Bild aus.', 'Please choose a watermark image.'),
  text: t('Bitte gib einen Text ein.', 'Please enter text.'),
  repair: t('Diese PDF konnte nicht wiederhergestellt werden.', 'This PDF could not be recovered.'),
  ocrLoad: t(
    'Texterkennung konnte nicht geladen werden. Prüfe deine Verbindung.',
    'Could not load OCR. Check your connection and try again.',
  ),
  noText: t(
    'Kein Text erkannt. Prüfe die Sprache und Scanqualität.',
    'No text detected. Check the language and scan quality.',
  ),
  noTextToOffice: t(
    'Diese PDF enthält keinen auslesbaren Text. Führe zuerst OCR aus.',
    'This PDF has no selectable text. Run OCR first.',
  ),
  large: t(
    'Die Datei ist zu groß für die Verarbeitung im Browser.',
    'This file is too large to process in the browser.',
  ),
  format: t('Dieses Format wird nicht unterstützt.', 'This format is not supported.'),
  type: t('Bitte prüfe den Dateityp.', 'Please check the file type.'),
};
function fail(error: unknown) {
  message.className = 'error';
  message.textContent =
    errors[(error as Error)?.message] ??
    t(
      'Verarbeitung fehlgeschlagen. Prüfe, ob die Datei gültig und nicht passwortgeschützt ist.',
      'Cannot process the file. Check that it is valid and not password protected.',
    );
}
function resetResult() {
  const previous = result.getAttribute('href');
  if (previous && !watermark) URL.revokeObjectURL(previous);
  result.removeAttribute('href');
  result.textContent = t('Herunterladen', 'Download');
  result.hidden = true;
  message.className = '';
  message.textContent = '';
}
function syncWatermarkOutput(out: WmOutput | null) {
  result.removeAttribute('href');
  if (out) {
    result.href = out.url;
    result.download = out.filename;
    result.hidden = false;
    message.className = '';
    message.textContent = out.status;
  } else {
    result.hidden = true;
    message.className = '';
    message.textContent = '';
  }
}
function showSavings(before: number, after: number) {
  const saved = (before - after) * 100 / before;
  const percent = saved > 0 && saved < 1 ? '<1%' : saved > 99 ? '>99%' : Math.round(saved) + '%';
  const size = (bytes: number) => {
    const mb = bytes >= 1024 * 1024;
    const value = bytes / (mb ? 1024 * 1024 : 1024);
    return value.toLocaleString(de ? 'de-DE' : 'en-US', { maximumFractionDigits: 2 }) + (mb ? ' MB' : ' KB');
  };
  const template = form.querySelector<HTMLTemplateElement>('#compression-result')!;
  message.replaceChildren(template.content.cloneNode(true));
  message.className = 'compression-result';
  const ring = message.querySelector<HTMLElement>('.savings-ring')!;
  ring.style.setProperty('--remaining', String(100 - saved));
  ring.querySelector('strong')!.textContent = percent;
  message.querySelector('.savings-details span')!.textContent = saved
    ? t('Deine PDF ist ' + percent + ' kleiner.', 'Your PDF is ' + percent + ' smaller.')
    : t('Keine weitere Verkleinerung auf dieser Stufe.', 'No reduction at this level.');
  message.querySelector('.savings-details strong')!.textContent = saved
    ? size(before) + ' → ' + size(after)
    : 'Original · ' + size(before);
}

function showDownload(data: Uint8Array, type: string, filename: string) {
  const previous = result.getAttribute('href');
  if (previous && !watermark) URL.revokeObjectURL(previous);
  const original = id === 'compress' && data.length === files[0].size;
  result.href = URL.createObjectURL(new Blob([new Uint8Array(data)], { type }));
  result.download = original ? files[0].name : filename;
  result.textContent = original ? t('Original herunterladen', 'Download original') : t('Herunterladen', 'Download');
  if (id === 'compress') showSavings(files[0].size, data.length);
  else {
    message.className = '';
    message.textContent = passwords
      ? t('PDF geschützt', 'PDF protected') + ' · ' + kb(data.length)
      : doneMessage(data.length);
  }
  result.hidden = false;
  revealDownload(result, submit, { status: message });
}

function place() {
  if (!mark || !page || !preview || preview.hidden) return;
  const ratio = ((mark.height / mark.width) * page.width) / page.height;
  const width = Math.min(+input('size').value / 100, 1 / ratio);
  const height = width * ratio;
  const left = (+input('x').value / 100) * (1 - width);
  const top = (+input('y').value / 100) * (1 - height);
  placement = { left, top, width, height };
  Object.assign(mark.style, { left: left * 100 + '%', top: top * 100 + '%', width: width * 100 + '%' });
}

function paint() {
  if (!mark) return;
  const ctx = mark.getContext('2d')!;
  const text = input('text').value.trim();
  ctx.font = '64px Arial';
  mark.width = Math.ceil(ctx.measureText(text || 'Text').width) + 10;
  mark.height = 90;
  ctx.font = '64px Arial';
  ctx.fillText(text, 5, 66);
  place();
}

let renderer: Awaited<ReturnType<typeof openPdf>> | undefined;
let organizer: ReturnType<typeof organize> | undefined;
let splitter: ReturnType<typeof createSplitter> | undefined;
let merger: ReturnType<typeof createMerger> | undefined;
let watermark: ReturnType<typeof createWatermark> | undefined;
let nup: ReturnType<typeof createNup> | undefined;
let crop: ReturnType<typeof createCrop> | undefined;
let pdfPreview: ReturnType<typeof createPdfPreview> | undefined;
let signatures: ReturnType<typeof createSignatures> | undefined;
let previewPage = 0;

async function renderPreview() {
  if (!preview || !page || !renderer) return;
  preview.hidden = true;
  const index = input('page').valueAsNumber;
  if (!input('page').validity.valid) return fail(Error('pages'));
  fieldset.disabled = true;
  try {
    message.textContent = t('Vorschau wird geladen…', 'Loading preview…');
    const { canvas, width, height } = await renderer.render(index, 1500);
    if (disposed) return;
    page.width = canvas.width;
    page.height = canvas.height;
    page.getContext('2d')!.drawImage(canvas, 0, 0);
    canvas.width = canvas.height = 0;
    previewPage = index;
    message.textContent = '';
    preview.hidden = false;
    if (signatures) signatures.showPage(index, width, height);
    else paint();
  } catch (error) {
    fail(error);
  } finally {
    fieldset.disabled = false;
  }
}

function positionMark(left: number, top: number) {
  const { width, height } = placement;
  const percent = (offset: number, size: number) =>
    size < 1 ? Math.max(0, Math.min(100, 100 * offset / (1 - size))) : 0;
  input('x').value = String(percent(left, width));
  input('y').value = String(percent(top, height));
  place();
}

if (preview && mark) {
  preview.addEventListener('click', (e) => {
    const rect = preview.getBoundingClientRect();
    resetResult();
    positionMark(
      (e.clientX - rect.left) / rect.width - placement.width / 2,
      (e.clientY - rect.top) / rect.height - placement.height / 2,
    );
  });
}

function discardFile(error: unknown) {
  files.length = 0;
  showFiles();
  fail(error);
}

function placeOutput(insidePanel: boolean) {
  const panel = insidePanel ? document.querySelector<HTMLElement>('.split-controls-pane') : null;
  const wmList = panel?.querySelector('#wm-pdf-list');
  if (panel && wmList) {
    panel.insertBefore(message, wmList);
    panel.insertBefore(result, wmList);
  } else if (panel) {
    panel.append(message, result);
  } else {
    form.append(message, result);
  }
}

function showFiles() {
  signatures?.close();
  signatures = undefined;
  passwords?.reset();
  organizer?.close();
  organizer = undefined;
  splitter?.close();
  splitter = undefined;
  watermark?.close();
  watermark = undefined;
  nup?.close();
  nup = undefined;
  crop?.close();
  crop = undefined;
  pdfPreview?.close();
  pdfPreview = undefined;
  if (renderer) void renderer.close().catch(() => {});
  renderer = undefined;
  if (preview && page) {
    preview.hidden = true;
    previewPage = 0;
    page.width = page.height = 0;
    input('page').removeAttribute('max');
    input('page').value = '1';
    document.querySelector('#page-limit')!.textContent = '';
  }
  resetResult();
  list.replaceChildren();
  const deck = id === 'merge' || id === 'fromjpg';
  settings.hidden = !files.length;
  editor.classList.toggle('has-file', files.length > 0);
  editor.classList.toggle('has-workspace', files.length > 0);
  if (footer) footer.hidden = files.length > 0;
  placeOutput(deck && files.length > 0);
  if (deck) {
    if (files.length > 0) {
      merger ??= createMerger(
        de,
        () => files,
        () => picker.click(),
        (dropped) => void choose(dropped),
        () => showFiles(),
        id === 'fromjpg',
      );
      merger.sync();
    } else {
      merger?.close();
      merger = undefined;
    }
  }
  files.forEach((file, i) => {
    const li = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = file.name;
    li.append(label);
    function button(text: string, aria: string, change: () => void, disabled = false) {
      const b = document.createElement('button');
      b.type = 'button';
      b.disabled = disabled;
      b.textContent = text;
      b.ariaLabel = aria + ' ' + file.name;
      b.onclick = () => {
        change();
        showFiles();
      };
      li.append(b);
    }
    if (picker.multiple) {
      button(
        '↑',
        t('Nach oben', 'Move up'),
        () => {
          [files[i - 1], files[i]] = [files[i], files[i - 1]];
        },
        i === 0,
      );
      button(
        '↓',
        t('Nach unten', 'Move down'),
        () => {
          [files[i], files[i + 1]] = [files[i + 1], files[i]];
        },
        i === files.length - 1,
      );
    }
    button('×', t('Entfernen', 'Remove'), () => {
      files.splice(i, 1);
    });
    list.append(li);
  });
}
async function choose(selected: FileList | null) {
  if (!selected?.length || fieldset.disabled) return;
  const batch = Array.from(selected);
  let assigned = false;
  fieldset.disabled = true;
  resetResult();
  try {
    if (!picker.multiple && batch.length > 1) throw Error('single');
    for (const f of batch) await validateUpload(f, id === 'fromjpg');
    if (disposed) return;
    assigned = true;
    if (picker.multiple) files.push(...batch);
    else files.splice(0, files.length, batch[0]);
    showFiles();
    if (id === 'organize' || id === 'split' || id === 'watermark' || id === 'nup' || id === 'crop' || standardPdf || preview) {
      settings.hidden = true;
      message.textContent = t('PDF wird geöffnet…', 'Opening PDF…');
      const { openPdf } = await import('./raster');
      if (disposed) return;
      renderer = await openPdf(files[0]);
      if (disposed) return void renderer.close().catch(() => {});
      if (id === 'organize') {
        organizer = organize(renderer, de, resetResult, discardFile);
        message.textContent = '';
      } else if (id === 'split') {
        splitter = createSplitter(renderer, de, resetResult);
        message.textContent = '';
      } else if (id === 'watermark') {
        watermark = createWatermark(
          renderer,
          files[0],
          de,
          syncWatermarkOutput,
          (index) => void runWatermarkIndex(index, true),
          () => {
            files.length = 0;
            showFiles();
          },
          fail,
        );
        message.textContent = '';
      } else if (id === 'nup') {
        nup = createNup(
          renderer,
          files[0],
          de,
          () => {
            files.length = 0;
            showFiles();
          },
          resetResult,
        );
        message.textContent = '';
      } else if (id === 'crop') {
        crop = createCrop(
          renderer,
          files[0],
          de,
          () => {
            files.length = 0;
            showFiles();
          },
          resetResult,
        );
        message.textContent = '';
      } else if (standardPdf) {
        pdfPreview = createPdfPreview(
          renderer,
          files[0],
          id,
          de,
          () => {
            files.length = 0;
            showFiles();
          },
          resetResult,
        );
        message.textContent = '';
      } else {
        input('page').max = String(renderer.count);
        if (id === 'sign') {
          signatures = createSignatures(renderer.count, de, (index) => {
            input('page').value = String(index);
            resetResult();
            void renderPreview();
          }, resetResult);
        }
        document.querySelector('#page-limit')!.textContent =
          (signatures ? '/ ' : t('Seiten: 1–', 'Pages: 1–')) + renderer.count;
        await renderPreview();
      }
      settings.hidden = false;
      placeOutput(true);
    }
  } catch (error) {
    if (disposed) return;
    if (assigned && !picker.multiple) discardFile(error);
    else fail(error);
  } finally {
    fieldset.disabled = false;
  }
}
picker.onchange = () => {
  void choose(picker.files);
  picker.value = '';
};
drop.ondragover = (e) => {
  e.preventDefault();
  drop.classList.add('active');
};
drop.ondragleave = () => drop.classList.remove('active');
drop.ondrop = (e) => {
  e.preventDefault();
  drop.classList.remove('active');
  choose(e.dataTransfer?.files ?? null);
};
settings.oninput = settings.onchange = (e) => {
  if (id === 'watermark') return;
  if (signatures && ((e.target as HTMLInputElement).name !== 'page' || e.type === 'change')) return;
  resetResult();
  if (passwords) passwords.validate();
  else if (nup) nup.sync();
  else if (crop) crop.sync();
  else if (pdfPreview) pdfPreview.sync();
  else if ((e.target as HTMLInputElement).name === 'page') {
    preview!.hidden = true;
    if (!input('page').validity.valid) fail(Error('pages'));
  } else paint();
};
if (preview)
  input('page').onchange = () => {
    resetResult();
    void renderPreview();
  };
if (id === 'sign') {
  const pageNumber = input('page');
  pageNumber.onkeydown = (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    // Committing the page number should navigate without submitting the PDF.
    pageNumber.blur();
    if (!fieldset.disabled && preview?.hidden && pageNumber.validity.valid) void renderPreview();
  };
}

async function runWatermarkIndex(index: number, fromRow = false) {
  if (!watermark || settings.hidden || fieldset.disabled) return;
  fieldset.disabled = true;
  message.className = '';
  message.textContent = t('Wird verarbeitet…', 'Processing…');
  try {
    const target = watermark.entryAt(index);
    const { processFiles } = await import('./operations');
    const { data } = await processFiles(id, [target.file], { watermark: target.options });
    if (disposed) return;
    watermark.setOutput(index, data, doneMessage(data.length));
    if (index === watermark.activeIndex()) {
      revealDownload(result, submit, { status: message, focus: !fromRow });
    } else {
      message.textContent = doneMessage(data.length);
    }
    // setOutput rebuilds the list. Reveal both new links, but keep focus in
    // the section where the user started the operation.
    const row = form.querySelector(`#wm-pdf-list:not([hidden]) [data-wm-item="${index}"]`);
    if (row) {
      revealDownload(
        row.querySelector<HTMLAnchorElement>('.wm-pdf-dl')!,
        row.querySelector<HTMLButtonElement>('.wm-pdf-apply')!,
        { focus: fromRow },
      );
    }
  } catch (error) {
    fail(error);
  } finally {
    fieldset.disabled = false;
  }
}

form.onsubmit = async (e) => {
  e.preventDefault();
  if (!files.length || settings.hidden || fieldset.disabled) return;
  if (passwords && !passwords.validate()) return;
  if (watermark) return void runWatermarkIndex(watermark.activeIndex());
  resetResult();
  fieldset.disabled = true;
  message.textContent = t('Wird verarbeitet…', 'Processing…');
  try {
    const split = splitter?.values();
    const cropValues = crop?.values();
    const options: Settings = {
      password: passwords?.value(),
      pages: organizer?.sequence() ?? split?.pages ?? input('pages')?.value,
      ranges: split?.ranges,
      mergeRanges: split?.mergeRanges,
      mode: input('mode')?.value,
      language: input('language')?.value,
      progress: (page) => {
        message.textContent = t('Texterkennung auf Seite ', 'Recognizing page ') + page + '…';
      },
      rotation: +input('rotation')?.value,
      perSheet: Number(input('perSheet')?.value) || undefined,
      nup: nup?.values(),
      crops: cropValues?.crops,
      resize: cropValues?.resize,
      text: input('text')?.value,
    };
    if (preview && (preview.hidden || previewPage !== input('page').valueAsNumber)) throw Error('pages');
    if (signatures) {
      options.signatures = await signatures.values();
    } else if (mark) {
      if (!options.text?.trim()) throw Error('text');
      const png = await new Promise<Blob>((resolve, reject) =>
        mark.toBlob((b) => (b ? resolve(b) : reject(Error()))),
      );
      options.stamp = {
        ...placement,
        page: +input('page').value,
        png: new Uint8Array(await png.arrayBuffer()),
      };
    }
    const { processFiles } = await import('./operations');
    const { data, ext } = await processFiles(id, files, options);
    if (disposed) return;
    const mimes: Record<string, string> = {
      jpg: 'image/jpeg',
      png: 'image/png',
      pdf: 'application/pdf',
      zip: 'application/zip',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
    const type = mimes[ext] ?? 'application/octet-stream';
    passwords?.reset();
    showDownload(data, type, 'PDFWerk-' + id + '.' + ext);
  } catch (error) {
    fail(error);
  } finally {
    fieldset.disabled = false;
  }
};

// The home page can be restored without unloading this document.
return () => {
  disposed = true;
  files.length = 0;
  showFiles();
};
}
