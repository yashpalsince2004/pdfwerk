import { documentPrint } from './document-print.ts';
import { prepareWordPreview } from './word-preview.ts';

export function initializeDocumentEditor() {

const de = document.documentElement.lang === 'de';
const panel = document.querySelector<HTMLElement>('[data-document-converter]')!;
const editor = panel.closest<HTMLElement>('.editor')!;
const id = editor.dataset.tool!;
const picker = panel.querySelector<HTMLInputElement>('#picker')!;
const holder = panel.querySelector<HTMLElement>('#document-preview')!;
const workspace = panel.querySelector<HTMLElement>('#doc-workspace')!;
const controls = workspace.querySelector<HTMLElement>('.split-controls-pane')!;
const filenameEl = panel.querySelector<HTMLElement>('#doc-filename')!;
const clearBtn = panel.querySelector<HTMLButtonElement>('#doc-clear')!;
const message = panel.querySelector<HTMLElement>('#message')!;
const print = panel.querySelector<HTMLButtonElement>('#print-document')!;
const drop = panel.querySelector<HTMLElement>('#drop')!;
const footer = document.querySelector<HTMLElement>('footer');
let revision = 0;

function resetView() {
  revision++;
  holder.replaceChildren();
  workspace.hidden = true;
  print.hidden = true;
  editor.classList.remove('has-file', 'has-workspace');
  panel.insertBefore(message, workspace);
  message.className = '';
  message.textContent = '';
  if (footer) footer.hidden = false;
}

async function preview(files: FileList) {
  const version = ++revision;
  holder.replaceChildren();
  workspace.hidden = true;
  print.hidden = true;
  editor.classList.remove('has-file', 'has-workspace');
  panel.insertBefore(message, workspace);
  if (footer) footer.hidden = false;
  message.className = '';
  message.textContent = de ? 'Vorschau wird erstellt …' : 'Preparing preview…';
  try {
    const file = files[0];
    if (
      files.length !== 1 ||
      !picker.accept.split(',').some((ext) => file.name.toLowerCase().endsWith(ext))
    ) {
      throw Error('type');
    }
    if (file.size > 16 * 1024 * 1024) throw Error('large');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (revision !== version) return;
    const markup = documentPrint(id, bytes, file.name);
    const iframe = document.createElement('iframe');
    iframe.title = de ? 'Druckvorschau' : 'Print preview';
    iframe.setAttribute('sandbox', 'allow-same-origin allow-modals');
    iframe.onload = async () => {
      if (version !== revision) return;
      filenameEl.textContent = file.name;
      filenameEl.title = file.name;
      workspace.hidden = false;
      editor.classList.add('has-file', 'has-workspace');
      controls.insertBefore(message, print);
      if (footer) footer.hidden = true;
      if (id === 'fromword') {
        const complete = await prepareWordPreview(iframe.contentDocument!).catch(() => false);
        if (version !== revision) return;
        message.textContent = complete ? '' : de
          ? 'Einige Elemente konnten nicht dargestellt werden. Prüfe die Vorschau vor dem Speichern.'
          : 'Some elements could not be displayed. Check the preview before saving.';
      } else {
        message.textContent = file.name;
      }
      print.hidden = false;
    };
    iframe.srcdoc = markup;
    holder.replaceChildren(iframe);
  } catch (error) {
    if (version !== revision) return;
    const reason = (error as Error).message;
    message.className = 'error';
    message.textContent =
      reason === 'type'
        ? (de ? 'Wähle eine Datei im Format ' : 'Choose one file in this format: ') + picker.accept
        : reason === 'large'
          ? de
            ? 'Datei zu groß. Wähle eine kleinere Datei (bis 16 MiB).'
            : 'File exceeds the processing limit. Choose a smaller file (up to 16 MiB).'
          : de
            ? 'Datei nicht lesbar. Prüfe das Format und den Passwortschutz.'
            : 'Cannot read this file. Check its format and remove password protection.';
  }
}

clearBtn.onclick = () => resetView();
picker.onchange = () => {
  if (picker.files?.length) void preview(picker.files);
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
  if (e.dataTransfer) void preview(e.dataTransfer.files);
};
print.onclick = () => {
  const frame = holder.querySelector('iframe')?.contentWindow;
  if (frame) {
    frame.focus();
    frame.print();
  }
};

return resetView;
}
