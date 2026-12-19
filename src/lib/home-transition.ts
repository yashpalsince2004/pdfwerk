// Both directions use the same timeline. Delays at either end let Back and
// Forward reverse ALL the effects together, even during the first few frames.
const TOTAL = 780;
const EXIT = 'cubic-bezier(.45, 0, .7, 1)';
const MOVE = 'cubic-bezier(.35, 0, .14, 1)';
const RISE = 'cubic-bezier(.2, .75, .22, 1)';
const metadata = 'title, meta[name="description"], link[rel="canonical"], link[hreflang], meta[property^="og:"], script[type="application/ld+json"]';

const pages = new Map<string, Promise<string>>();

function fetchHtml(url: string) {
  let page = pages.get(url);
  if (!page) {
    page = fetch(url).then(response => {
      if (!response.ok) throw Error('Tool unavailable');
      return response.text();
    }).catch(error => {
      pages.delete(url);
      throw error;
    });
    pages.set(url, page);
  }
  return page;
}

function readPage(doc: Document) {
  return {
    main: doc.querySelector<HTMLElement>('#main')!,
    head: [...doc.head.querySelectorAll(metadata)],
    // Astro inlines the page's styles in production and uses individual style tags in dev.
    styles: [...doc.head.querySelectorAll('style')].filter(style =>
      style.textContent?.includes(doc === document ? '#grid' : '.editor'),
    ),
    languages: [...doc.querySelectorAll('.language a')].map(a => a.getAttribute('href')!),
  };
}

function setRoute(page: ReturnType<typeof readPage>) {
  document.head.querySelectorAll(metadata).forEach(node => node.remove());
  document.head.append(...page.head);
  document.querySelectorAll<HTMLAnchorElement>('.language a').forEach((a, index) => {
    a.href = page.languages[index];
  });
  document.querySelectorAll<HTMLAnchorElement>('header nav .menu a').forEach(a => {
    if (a.pathname === location.pathname) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function textRect(element: Element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect?.() ?? element.getBoundingClientRect();
}

function motion(home: HTMLElement, card: HTMLAnchorElement, editor: HTMLElement, back: boolean) {
  const animations: Animation[] = [];
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !card.animate) return animations;

  function play(node: Element | null, frames: Keyframe[], start: number, duration: number, easing: string) {
    if (!node) return;
    const rest = TOTAL - start - duration;
    animations.push(node.animate(frames, {
      duration, easing, fill: 'both', direction: back ? 'reverse' : 'normal',
      delay: back ? rest : start, endDelay: back ? start : rest,
    }));
  }

  const centerX = (r: DOMRect) => r.left + r.width / 2;
  const centerY = (r: DOMRect) => r.top + r.height / 2;
  const from = card.getBoundingClientRect();
  const middle = window.innerWidth / 2;
  const outgoing = home.querySelectorAll<HTMLElement>(
    '.card:not([hidden]), .filters button, .art, .hero h1, .hero p, .search, #how, #faq',
  );
  for (const element of outgoing) {
    if (element === card) continue;
    const rect = element.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
    const x = centerX(rect);
    const isCard = element.classList.contains('card');
    const pivot = isCard ? centerX(from) : middle;
    const left = Math.abs(x - pivot) > 2 ? x < pivot
      : isCard ? x <= middle : element.matches('h1, .search, #how');
    // Move each side as a group so neighbouring cards never pass through one another.
    const distance = left ? -Math.max(middle, from.left) : Math.max(middle, window.innerWidth - from.right);
    const delay = isCard ? Math.min(50, Math.abs(rect.top - from.top) * .12) : 0;
    play(element, [
      { opacity: 1, transform: 'none' },
      { opacity: 0, transform: `translate3d(${distance}px, 0, 0)` },
    ], delay, isCard ? 290 : 260, EXIT);
  }
  play(home.querySelector('.hero'), [{opacity: 1}, {opacity: 0}], 50, 230, EXIT);
  play(card, [{opacity: 1}, {opacity: 0}], 0, 185, EXIT);

  // Only the editor copy of the shared icon and title is painted. Measure the
  // glyphs, since the left-aligned card heading occupies the whole card width.
  function travel(selector: string, target: string, start: number) {
    const source = card.querySelector(selector)!;
    const dest = editor.querySelector(target)!;
    const title = selector === 'h2';
    const a = title ? textRect(source) : source.getBoundingClientRect();
    const b = title ? textRect(dest) : dest.getBoundingClientRect();
    if (!a.width || !b.width) return;
    const dx = centerX(a) - centerX(b);
    const dy = centerY(a) - centerY(b);
    play(dest, [
      { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${a.width / b.width})` },
      { transform: 'none' },
    ], start, 460, MOVE);
  }
  travel('.toolicon', ':scope > .toolicon', 145);
  travel('h2', ':scope > h1', 165);

  function rise(node: Element | null, distance: string, start: number) {
    play(node, [
      { opacity: 0, transform: `translate3d(0, ${distance}, 0)` },
      { opacity: 1, transform: 'none' },
    ], start, TOTAL - start, RISE);
  }
  const drop = editor.querySelector('#drop')!;
  rise(editor.querySelector(':scope > p'), '28px', 455);
  const lift = `${Math.max(96, window.innerHeight - drop.getBoundingClientRect().top)}px`;
  rise(drop, lift, 390);
  rise(editor.querySelector('.privacy'), lift, 390);
  rise(editor.querySelector('.doc-landing-note'), lift, 390);
  rise(document.querySelector('footer'), '100%', 450);
  return animations;
}

let stopPrevious: (() => void) | undefined;

export async function transitionToTool(card: HTMLAnchorElement) {
  const url = card.href;
  const origin = location.href;
  const html = await fetchHtml(url);
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const tool = readPage(parsed);
  if (!tool.main?.querySelector('.editor #drop')) throw Error('Invalid tool page');
  const template = tool.main;
  tool.main = template.cloneNode(true) as HTMLElement;
  const initialize = tool.main.querySelector('[data-document-converter]')
    ? (await import('./document-editor.ts')).initializeDocumentEditor
    : (await import('./editor.ts')).initializeEditor;
  if (!card.isConnected || location.href !== origin) return;

  stopPrevious?.();
  const home = readPage(document);
  const footer = document.querySelector('footer')!;
  const header = document.querySelector('header')!;
  const filters = home.main.querySelector<HTMLElement>('.filters')!;
  const previousRestoration = history.scrollRestoration;
  let scroll: number;
  let filtersX: number;
  let dispose: (() => void) | undefined;
  let running: Animation[] = [];
  let onTool = false;

  function setHomeLayer() {
    home.main.removeAttribute('id');
    home.main.setAttribute('inert', '');
    home.main.classList.add('home-motion');
    home.main.style.top = `${header.getBoundingClientRect().height - scroll}px`;
    card.classList.add('motion-source');
    filters.scrollLeft = filtersX;
  }

  async function navigate(toTool: boolean) {
    if (onTool === toTool) return;
    onTool = toTool;
    setRoute(toTool ? tool : home);
    if (running.length) {
      for (const effect of running) effect.reverse();
      return;
    }

    if (toTool) {
      scroll = window.scrollY;
      filtersX = filters.scrollLeft;
      card.style.transform = getComputedStyle(card).transform;
      document.head.append(...tool.styles);
      setHomeLayer();
      footer.before(tool.main);
      window.scrollTo({ top: 0, behavior: 'instant' });
    } else {
      // Release file previews and reset the tool to its landing layout first.
      dispose?.();
      dispose = undefined;
      const fresh = template.cloneNode(true) as HTMLElement;
      tool.main.replaceWith(fresh);
      tool.main = fresh;
      document.head.append(...home.styles);
      tool.main.before(home.main);
      setHomeLayer();
    }

    tool.main.setAttribute('inert', '');
    const editor = tool.main.querySelector<HTMLElement>('.editor')!;
    running = motion(home.main, card, editor, !toTool);
    await Promise.allSettled(running.map(effect => effect.finished));
    for (const effect of running) effect.cancel?.();
    running = [];
    tool.main.removeAttribute('inert');
    if (onTool) {
      dispose = initialize();
      home.main.remove();
      home.styles.forEach(style => style.remove());
      const heading = editor.querySelector('h1')!;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    } else {
      tool.main.remove();
      tool.styles.forEach(style => style.remove());
      home.main.id = 'main';
      home.main.removeAttribute('inert');
      home.main.classList.remove('home-motion');
      home.main.style.top = '';
      card.classList.remove('motion-source');
      card.style.transform = '';
      window.scrollTo({ top: scroll, behavior: 'instant' });
      card.focus({ preventScroll: true });
      history.scrollRestoration = previousRestoration;
    }
  }

  function onHistory() {
    const forward = location.pathname === new URL(url).pathname;
    if (forward) history.scrollRestoration = 'manual';
    void navigate(forward).catch(() => location.replace(location.href));
  }
  window.addEventListener('popstate', onHistory);
  stopPrevious = () => window.removeEventListener('popstate', onHistory);
  history.scrollRestoration = 'manual';
  history.pushState({ pdfwerkTool: url }, '', url);
  await navigate(true);
}

export function setupHomeCardTransition(grid: HTMLElement) {
  let pending = false;
  function warm(event: Event) {
    const card = (event.target as Element).closest<HTMLAnchorElement>('a.card');
    if (card?.origin !== location.origin || typeof fetch !== 'function') return;
    void fetchHtml(card.href).catch(() => {});
    if (card.hasAttribute('data-split')) void import('./editor.ts').catch(() => {});
  }
  grid.addEventListener('pointerover', warm);
  grid.addEventListener('focusin', warm);
  grid.addEventListener('click', e => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    const card = (e.target as Element).closest<HTMLAnchorElement>('a.card');
    if (!card || card.origin !== location.origin || card.target || card.hasAttribute('download')) return;
    if (typeof DOMParser === 'undefined' || typeof fetch !== 'function') return;
    e.preventDefault();
    if (pending) return;
    pending = true;
    void transitionToTool(card).catch(() => {
      if (location.href === card.href) location.replace(card.href);
      else location.assign(card.href);
    }).finally(() => { pending = false; });
  });
}
