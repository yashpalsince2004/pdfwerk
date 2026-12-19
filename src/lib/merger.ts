/**
 * Interactive multi-file deck workspace (used by Merge PDF and JPG to PDF):
 * file cards with lazy thumbnails, drag-and-drop + arrow reordering, '+' add button, and readiness state.
 */
export function createMerger(
  de: boolean,
  getFiles: () => File[],
  onAddClick: () => void,
  onDropFiles: (files: FileList | null) => void,
  onMutate: () => void,
  isImages = false,
) {
  const t = (german: string, english: string) => (de ? german : english);
  const pane = document.querySelector<HTMLElement>('.merge-pane')!;
  const grid = document.querySelector<HTMLOListElement>('#merge-grid')!;
  const addBtn = document.querySelector<HTMLButtonElement>('#merge-add')!;
  const countBadge = document.querySelector<HTMLElement>('#merge-count')!;
  const hint = document.querySelector<HTMLElement>('#merge-hint')!;
  const ready = document.querySelector<HTMLElement>('#merge-ready')!;
  const submit = document.querySelector<HTMLButtonElement>('#merge-submit')!;

  const thumbCache = new WeakMap<File, string>();
  const pageCountCache = new WeakMap<File, number>();
  const objectUrls: string[] = [];
  const minFiles = isImages ? 1 : 2;
  let dragIndex: number | null = null;
  let rendering = false;
  let closed = false;

  addBtn.onclick = () => onAddClick();

  pane.ondragover = (event) => {
    if (dragIndex !== null || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    pane.classList.add('is-file-drop');
  };
  pane.ondragleave = (event) => {
    if (!pane.contains(event.relatedTarget as Node | null)) {
      pane.classList.remove('is-file-drop');
    }
  };
  pane.ondrop = (event) => {
    if (dragIndex !== null) return;
    if (!event.dataTransfer?.files?.length) return;
    event.preventDefault();
    pane.classList.remove('is-file-drop');
    onDropFiles(event.dataTransfer.files);
  };

  function clearDragState() {
    dragIndex = null;
    grid.querySelectorAll('.is-dragging, .is-drop-target').forEach((el) => {
      el.classList.remove('is-dragging', 'is-drop-target');
    });
  }

  function moveFile(from: number, to: number) {
    const files = getFiles();
    if (from === to || from < 0 || to < 0 || from >= files.length || to >= files.length) return;
    const [moved] = files.splice(from, 1);
    files.splice(to, 0, moved);
    onMutate();
  }

  function metaText(file: File) {
    if (isImages) {
      return (file.size / 1024).toLocaleString(de ? 'de-DE' : 'en-US', { maximumFractionDigits: 1 }) + ' KB';
    }
    const count = pageCountCache.get(file) ?? 0;
    return count > 0 ? `${count} ${count === 1 ? t('Seite', 'page') : t('Seiten', 'pages')}` : '';
  }

  async function renderThumbnails() {
    if (rendering || closed) return;
    rendering = true;
    try {
      while (!closed) {
        const files = getFiles();
        const nextFile = files.find((file) => !thumbCache.has(file) && !pageCountCache.has(file));
        if (!nextFile) break;
        if (isImages) {
          const url = URL.createObjectURL(nextFile);
          objectUrls.push(url);
          thumbCache.set(nextFile, url);
          pageCountCache.set(nextFile, 1);
        } else {
          try {
            const { openPdf } = await import('./raster');
            const pdf = await openPdf(nextFile);
            try {
              pageCountCache.set(nextFile, pdf.count);
              const { canvas } = await pdf.render(1, 240);
              const url = canvas.toDataURL('image/jpeg', 0.8);
              canvas.width = canvas.height = 0;
              thumbCache.set(nextFile, url);
            } finally {
              await pdf.close();
            }
          } catch {
            pageCountCache.set(nextFile, 0);
          }
        }
        if (closed) return;
        const index = getFiles().indexOf(nextFile);
        if (index !== -1) {
          const card = grid.children[index] as HTMLElement | undefined;
          const frame = card?.querySelector<HTMLElement>('.merge-thumb-frame');
          const meta = card?.querySelector<HTMLElement>('.merge-pages');
          const url = thumbCache.get(nextFile);
          if (frame && url) {
            const img = document.createElement('img');
            img.alt = '';
            img.src = url;
            frame.replaceChildren(img);
          }
          if (meta) meta.textContent = metaText(nextFile);
        }
      }
    } finally {
      rendering = false;
    }
  }

  function sync() {
    const files = getFiles();
    countBadge.textContent = String(files.length);
    hint.hidden = files.length >= minFiles;
    ready.hidden = files.length < minFiles;
    if (files.length >= minFiles) {
      ready.textContent = isImages
        ? t(
            `${files.length} ${files.length === 1 ? 'Bild' : 'Bilder'} ausgewählt. Jedes Bild wird eine Seite.`,
            `${files.length} ${files.length === 1 ? 'image' : 'images'} selected. Drag cards to adjust the order.`,
          )
        : t(
            `${files.length} PDFs ausgewählt. Ziehe die Karten, um die Reihenfolge anzupassen.`,
            `${files.length} PDFs selected. Drag cards to adjust the order.`,
          );
    }
    submit.disabled = files.length < minFiles;

    grid.replaceChildren(
      ...files.map((file, i) => {
        const card = document.createElement('li');
        card.className = 'merge-card';
        card.draggable = files.length > 1;
        card.ondragstart = (event) => {
          if ((event.target as Element | null)?.closest('button') || files.length <= 1) {
            event.preventDefault();
            return;
          }
          dragIndex = i;
          card.classList.add('is-dragging');
          if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', file.name);
          }
        };
        card.ondragover = (event) => {
          if (dragIndex === null) return;
          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
          if (dragIndex !== i) card.classList.add('is-drop-target');
        };
        card.ondragleave = (event) => {
          if (!card.contains(event.relatedTarget as Node | null)) {
            card.classList.remove('is-drop-target');
          }
        };
        card.ondrop = (event) => {
          if (dragIndex === null) return;
          event.preventDefault();
          const from = dragIndex;
          clearDragState();
          if (from !== i) moveFile(from, i);
        };
        card.ondragend = () => clearDragState();

        const actions = document.createElement('div');
        actions.className = 'merge-card-actions';
        const makeBtn = (symbol: string, label: string, onClick: () => void, disabled = false) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = symbol;
          btn.disabled = disabled;
          btn.setAttribute('aria-label', `${label} ${file.name}`);
          btn.onclick = onClick;
          return btn;
        };
        actions.append(
          makeBtn('←', t('Nach vorne verschieben', 'Move earlier'), () => moveFile(i, i - 1), i === 0),
          makeBtn(
            '→',
            t('Nach hinten verschieben', 'Move later'),
            () => moveFile(i, i + 1),
            i === files.length - 1,
          ),
          makeBtn('×', t('Entfernen', 'Remove'), () => {
            files.splice(i, 1);
            onMutate();
          }),
        );

        const frame = document.createElement('div');
        frame.className = 'merge-thumb-frame';
        const cachedUrl = thumbCache.get(file);
        if (cachedUrl) {
          const img = document.createElement('img');
          img.alt = '';
          img.src = cachedUrl;
          frame.append(img);
        } else {
          const placeholder = document.createElement('span');
          placeholder.className = 'merge-placeholder';
          placeholder.textContent = isImages ? 'IMG' : 'PDF';
          frame.append(placeholder);
        }

        const name = document.createElement('strong');
        name.className = 'merge-name';
        name.textContent = file.name;
        name.title = file.name;

        const meta = document.createElement('span');
        meta.className = 'merge-pages';
        meta.textContent = metaText(file);

        card.append(actions, frame, name, meta);
        return card;
      }),
    );

    void renderThumbnails();
  }

  return {
    sync,
    close() {
      closed = true;
      for (const url of objectUrls) URL.revokeObjectURL(url);
      objectUrls.length = 0;
      addBtn.onclick = null;
      pane.ondragover = pane.ondragleave = pane.ondrop = null;
      grid.replaceChildren();
    },
  };
}
