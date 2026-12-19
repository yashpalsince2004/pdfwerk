// Layout uses the physical page size. Only the on-screen view scales to the pane.
export async function prepareWordPreview(frame: Document) {
  const page = frame.querySelector<HTMLElement>('.word-page')!;
  const template = frame.querySelector<HTMLTemplateElement>('#word-next')!;
  const view = frame.defaultView!;
  const content = page.querySelector('main')!;
  for (const marker of content.querySelectorAll('.page-break')) {
    const p = marker.closest('p');
    if (!p || p.parentElement !== content) continue;
    const tail = frame.createRange();
    tail.setStartAfter(marker);
    tail.setEnd(p, p.childNodes.length);
    const remainder = p.cloneNode(false) as HTMLElement;
    remainder.append(tail.extractContents());
    marker.remove();
    remainder.style.breakBefore = 'page';
    p.after(remainder);
  }
  const ready = async () => {
    frame.body.getBoundingClientRect();
    await Promise.all([frame.fonts.ready, ...Array.from(frame.images, image => image.decode().catch(() => {}))]);
  };
  await ready();
  if (!frame.defaultView) return false;
  const style = view.getComputedStyle(page);
  const width = parseFloat(style.width);
  const limit = parseFloat(style.minHeight) - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  let main = content;
  const blocks = Array.from(content.children) as HTMLElement[];
  const split = () => {
    const next = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    frame.body.insertBefore(next, template);
    main = next.querySelector('main')!;
  };
  // Oversized blocks can still flow across physical sheets when printed.
  if (limit > 0 && (main.offsetHeight > limit || blocks.some(b => b.style.breakBefore === 'page'))) {
    content.replaceChildren();
    for (const block of blocks) {
      if (block.style.breakBefore === 'page' && main.childElementCount) {
        split();
        block.style.breakBefore = '';
      }
      main.append(block);
      if (main.childElementCount > 1 && main.getBoundingClientRect().height > limit + 0.5) {
        const previous = block.previousElementSibling as HTMLElement;
        const keep = previous.style.breakAfter === 'avoid' && previous.previousElementSibling;
        split();
        if (keep) main.append(previous);
        main.append(block);
      }
    }
    await ready();
  }
  if (width > 0 && frame.defaultView) {
    const fit = () => frame.body.style.setProperty('--word-fit', String(Math.min(1, frame.documentElement.clientWidth / width)));
    fit();
    view.addEventListener('resize', fit);
  }
  return !frame.querySelector('[name="unsupported-word-content"]') &&
    Array.from(frame.images).every(image => image.naturalWidth > 0);
}
