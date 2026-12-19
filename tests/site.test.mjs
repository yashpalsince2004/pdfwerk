import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { tools, href } from '../src/lib/tools.ts';
import { transitionToTool } from '../src/lib/home-transition.ts';
const site = 'https://pdfwerk.de';
const read = (route) => readFileSync('dist' + route + 'index.html', 'utf8');

test('Sitemap, internal links, search metadata and language alternates agree', () => {
  const map = readFileSync('dist/sitemap.xml', 'utf8');
  const titles = new Set();
  for (const lang of ['de', 'en'])
    for (const tool of [undefined, ...tools]) {
      const route = href(lang, tool);
      const dom = new JSDOM(read(route), { url: site + route });
      const doc = dom.window.document;
      assert.ok(map.includes('<loc>' + site + route + '</loc>'));
      assert.equal(doc.documentElement.lang, lang);
      assert.equal(doc.querySelectorAll('h1').length, 1);
      assert.ok(doc.querySelector('[name=description]').content);
      assert.equal(doc.querySelector('[rel=canonical]').href, site + route);
      for (const language of ['en', 'de'])
        assert.equal(doc.querySelector('[hreflang=' + language + ']').href, site + href(language, tool));
      assert.equal(
        JSON.parse(doc.querySelector('[type="application/ld+json"]').textContent).url,
        site + route,
      );
      assert.ok(!titles.has(doc.title));
      titles.add(doc.title);
      for (const node of doc.querySelectorAll('a,link,[src]')) {
        const { origin, pathname, hash } = new URL(
          node.getAttribute('href') ?? node.getAttribute('src') ?? route,
          site + route,
        );
        assert.equal(origin, site);
        assert.ok(
          existsSync('dist' + pathname + (pathname.endsWith('/') ? 'index.html' : '')),
          pathname,
        );
        if (hash) assert.ok(read(pathname).includes('id="' + hash.slice(1) + '"'));
      }
      if (tool) {
        assert.equal(doc.querySelector('[data-tool]').dataset.tool, tool.id);
        const picker = doc.querySelector('#picker');
        const multiple = ['merge', 'fromjpg'].includes(tool.id);
        assert.equal(picker.multiple, multiple, route);
        assert.equal(picker.hasAttribute('multiple'), multiple, route);
        if (tool.id === 'ocr')
          assert.equal(doc.querySelector('select').value, lang === 'de' ? 'deu' : 'eng');
        if (tool.id === 'split') {
          const description = doc.querySelector('[name=description]').content;
          assert.match(description, lang === 'de' ? /ohne Upload/i : /without uploading/i);
          assert.match(description, /ZIP/);
          assert.match(description, lang === 'de' ? /auf deinem Gerät/ : /on your device/);
          assert.equal(doc.querySelector('[property="og:description"]').content, description);
          assert.equal(JSON.parse(doc.querySelector('[type="application/ld+json"]').textContent).description, description);
          assert.ok(doc.querySelector('[data-split-tab="range"]'));
          assert.ok(doc.querySelector('[data-split-tab="pages"]'));
          assert.ok(doc.querySelector('[data-range-mode="custom"]'));
          assert.ok(doc.querySelector('[data-range-mode="fixed"]'));
          assert.ok(doc.querySelector('#add-range'));
          assert.deepEqual(
            [...doc.querySelectorAll('[name=splitDownload] option')].map((o) => o.value),
            ['zip', 'merged'],
          );
          assert.equal(doc.querySelector('[name=splitDownload]').value, 'merged');
        }
        if (tool.id === 'rotate') assert.equal(doc.querySelector('[name=pages]').required, false);
        if (tool.id === 'nup') {
          assert.deepEqual(
            [...doc.querySelectorAll('[data-nup-preset]')].map((b) => b.dataset.nupPreset),
            ['2', '4', '6', '9', '16', 'custom'],
          );
          assert.equal(doc.querySelector('[data-nup-preset="2"]').getAttribute('aria-pressed'), 'true');
          assert.deepEqual(
            [...doc.querySelectorAll('[data-nup-paper]')].map((b) => b.dataset.nupPaper),
            ['a4', 'letter', 'legal'],
          );
          assert.deepEqual(
            [...doc.querySelectorAll('[data-nup-orient]')].map((b) => b.dataset.nupOrient),
            ['portrait', 'landscape'],
          );
          assert.deepEqual(
            [...doc.querySelectorAll('[data-nup-fill]')].map((b) => b.dataset.nupFill),
            ['across', 'down'],
          );
          assert.equal(doc.querySelector('#nup-custom-grid').hidden, true);
          assert.equal(doc.querySelector('[name=nupMargin]').value, '18');
          assert.equal(doc.querySelector('[name=nupGap]').value, '10');
          assert.equal(doc.querySelector('[name=nupBorder]').checked, false);
          assert.ok(doc.querySelector('.split-pages-pane #nup-sheet'));
          assert.ok(doc.querySelector('.split-controls-pane #nup-summary'));
        }
        if (tool.id === 'crop') {
          assert.deepEqual(
            [...doc.querySelectorAll('[data-crop-handle]')].map((el) => el.dataset.cropHandle),
            ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'],
          );
          assert.deepEqual(
            [...doc.querySelectorAll('[data-crop-tab]')].map((el) => el.dataset.cropTab),
            ['crop', 'resize'],
          );
          assert.deepEqual(
            [...doc.querySelectorAll('[name^=crop]')].map((el) => el.name),
            ['cropTop', 'cropRight', 'cropBottom', 'cropLeft'],
          );
          assert.ok(doc.querySelector('#crop-apply-all'));
          assert.ok(doc.querySelector('#crop-reset'));
          assert.equal(doc.querySelector('#crop-resize-panel').hidden, true);
          assert.ok(doc.querySelector('.split-pages-pane #crop-page'));
          assert.ok(doc.querySelector('.split-controls-pane #crop-submit'));
        }
        assert.ok(doc.querySelector('.split-workspace'), route);
        assert.ok(doc.querySelector('.split-pages-pane'), route);
        assert.ok(doc.querySelector('.split-controls-pane'), route);
        assert.ok(doc.querySelector('.split-controls-pane .merge-panel-title'), route);
      }
      dom.window.close();
    }
  assert.equal(titles.size, (tools.length + 1) * 2);
});

for (const lang of ['de', 'en'])
  test(lang + ' landing page search, filtering, reset and theme', async (t) => {
    const html = read(href(lang));
    assert.doesNotMatch(html, /operations\.|pdf\.worker|raster\./);
    const dom = new JSDOM(html, { url: site + href(lang), runScripts: 'outside-only' });
    const { window } = dom;
    const doc = window.document;
    globalThis.document = doc;
    globalThis.window = window;
    t.after(() => {
      delete globalThis.document;
      delete globalThis.window;
      dom.window.close();
    });
    for (const script of doc.querySelectorAll('script[type="module"]')) {
      if (script.src) await import('../dist' + new URL(script.src).pathname + '?lang=' + lang);
      else window.eval('(()=>{' + script.textContent + '})()');
    }
    const visible = () => [...doc.querySelectorAll('.card:not([hidden])')];
    assert.equal(doc.querySelectorAll('[data-group-section]').length, 0);
    assert.equal(doc.querySelectorAll('#grid > .card').length, tools.length);
    assert.equal(visible().length, tools.length);
    doc.querySelector('[data-cat=organize]').click();
    assert.deepEqual(
      visible().map((a) => a.querySelector('h2').textContent),
      lang === 'en'
        ? ['Merge PDF', 'Split PDF', 'Organize PDF', 'Pages per sheet', 'Crop & resize PDF']
        : ['PDF zusammenfügen', 'PDF teilen', 'PDF organisieren', 'Seiten pro Blatt', 'PDF zuschneiden & skalieren'],
    );
    doc.querySelector('[data-cat=all]').click();
    assert.equal(visible().length, tools.length);
    doc.querySelector('[data-cat=optimize]').click();
    assert.deepEqual(
      visible().map((a) => a.querySelector('h2').textContent),
      lang === 'en'
        ? ['Compress PDF', 'Repair PDF', 'OCR PDF']
        : ['PDF komprimieren', 'PDF reparieren', 'OCR PDF'],
    );
    doc.querySelector('[data-cat=convert]').click();
    assert.deepEqual(
      visible().map((a) => a.querySelector('h2').textContent),
      tools.filter(t => t.category === 'convert').map(t => t[lang][1]),
    );
    doc.querySelector('[data-cat=edit]').click();
    assert.deepEqual(
      visible().map((a) => a.pathname),
      tools.filter(t => t.category === 'edit').map(t => href(lang, t)),
    );
    doc.querySelector('[data-cat=all]').click();
    const q = doc.querySelector('#query');
    const search = (value) => {
      q.value = value;
      q.dispatchEvent(new window.Event('input'));
    };
    search(lang === 'en' ? 'password' : 'Passwort');
    assert.deepEqual(visible().map(a => a.pathname), [lang === 'en' ? '/en/protect-pdf/' : '/pdf-schuetzen/']);
    search('zusammenfuegen');
    assert.deepEqual(
      visible().map((a) => a.pathname),
      [href(lang, tools[0])],
    );
    doc.querySelector('[data-cat=convert]').click();
    assert.equal(visible().length, 0);
    assert.equal(doc.querySelector('#empty').hidden, false);
    doc.querySelector('#empty button').click();
    assert.equal(visible().length, tools.length);
    doc.querySelector('[data-cat=convert]').click();
    assert.equal(visible().length, tools.filter((t) => t.category === 'convert').length);
    doc.querySelector('#theme').click();
    assert.equal(doc.documentElement.dataset.theme, 'dark');
  });

test('Convert PDF navigation on both languages lists only working routes in direction order',()=>{
  for(const lang of ['en','de']){
    const doc=new JSDOM(read(href(lang))).window.document;
    const menu=doc.querySelector('nav details.convert-nav');
    assert.equal(menu.querySelector('summary').textContent.trim(),lang==='en'?'Convert PDF':'PDF konvertieren');
    const sections=menu.querySelectorAll('section');
    const links=section=>[...section.querySelectorAll('a')].map(a=>a.getAttribute('href'));
    assert.deepEqual(links(sections[0]),['fromjpg','fromword','frompowerpoint','fromexcel','fromhtml'].map(id=>href(lang,tools.find(t=>t.id===id))));
    assert.deepEqual(links(sections[1]),['tojpg','toword','topowerpoint','toexcel','topdfa'].map(id=>href(lang,tools.find(t=>t.id===id))));
  }
});

test('All tools navigation groups every tool into the seven-column menu',()=>{
  for(const lang of ['en','de']){
    const doc=new JSDOM(read(href(lang))).window.document;
    const menu=doc.querySelector('nav details.directory .mega-menu');
    const sections=[...menu.querySelectorAll('section')];
    assert.deepEqual(sections.map(s=>s.querySelector('strong').textContent),lang==='en'
      ? ['ORGANIZE PDF','OPTIMIZE PDF','CONVERT TO PDF','CONVERT FROM PDF','EDIT PDF','PDF SECURITY']
      : ['PDF ORGANISIEREN','PDF OPTIMIEREN','IN PDF UMWANDELN','AUS PDF UMWANDELN','PDF BEARBEITEN','PDF SICHERHEIT']);
    const links=sections.flatMap(s=>[...s.querySelectorAll('a')].map(a=>a.getAttribute('href')));
    assert.equal(links.length,tools.length);
    assert.deepEqual(new Set(links),new Set(tools.map(t=>href(lang,t))));
  }
  const baseCss = readFileSync('src/styles/base.css', 'utf8');
  assert.match(baseCss, /@keyframes nav-drop/);
  assert.match(baseCss, /\.dropdown\[open\]\s*>\s*\.menu/);
  assert.match(baseCss, /left:\s*0;\s*\n\s*right:\s*0;/);
  assert.match(baseCss, /::view-transition-new\(root\)/);
});

test('Home Split PDF card transitions in-place: slides other cards out, centers hero & raises upload/footer', async () => {
  const dom = new JSDOM(read('/en/'), { url: site + '/en/' });
  const { window } = dom;
  const doc = window.document;
  const calls = [];

  const prevFetch = globalThis.fetch;
  globalThis.document = doc;
  globalThis.window = window;
  globalThis.DOMParser = window.DOMParser;
  globalThis.getComputedStyle = window.getComputedStyle.bind(window);
  globalThis.location = window.location;
  globalThis.history = window.history;
  try {
    window.scrollTo = () => {};
    globalThis.fetch = window.fetch = async (url) => {
      const pathname = new URL(String(url), site).pathname;
      return { ok: true, text: async () => read(pathname) };
    };
    window.Element.prototype.animate = function (keyframes, options) {
      calls.push({ el: this, keyframes, options });
      return { finished: Promise.resolve() };
    };

    // Position cards cleanly in a 4-column layout so left/right exit direction is deterministic.
    const cards = [...doc.querySelectorAll('#grid .card')];
    cards.forEach((c, i) => {
      const col = i % 4;
      const row = Math.floor(i / 4);
      c.getBoundingClientRect = () => ({
        left: 100 + col * 240,
        top: 300 + row * 180,
        width: 220,
        height: 160,
        right: 320 + col * 240,
        bottom: 460 + row * 180,
      });
    });

    const splitCard = doc.querySelector('#grid a[href="/en/split-pdf/"]');
    assert.ok(splitCard);
    const getRect = window.Element.prototype.getBoundingClientRect;
    window.Element.prototype.getBoundingClientRect = function () {
      if (this.matches('.card .toolicon, .card h2')) {
        return new window.DOMRect(360, this.matches('h2') ? 385 : 320, 50, 40);
      }
      if (this.matches('.editor > .toolicon, .editor > h1')) {
        return new window.DOMRect(460, this.matches('h1') ? 160 : 100, 100, 60);
      }
      return getRect.call(this);
    };
    const home = doc.querySelector('#main');
    doc.querySelector('#query').value = 'split';
    function checkMetadata(path) {
      const expected = new JSDOM(read(path)).window.document;
      const selector = 'title, meta[name=description], link[rel=canonical], link[hreflang], meta[property], script[type="application/ld+json"]';
      const metadata = (page) => [...page.head.querySelectorAll(selector)].map(node => node.outerHTML);
      assert.deepEqual(metadata(doc), metadata(expected));
      assert.equal(doc.querySelector('.language [lang=de]').href, expected.querySelector('link[hreflang=de]').href);
      expected.defaultView.close();
    }
    await transitionToTool(splitCard);
    checkMetadata('/en/split-pdf/');

    assert.equal(window.location.pathname, '/en/split-pdf/');
    assert.ok(doc.querySelector('#main .editor[data-tool="split"]'));
    assert.equal(doc.querySelector('#main .editor h1').textContent, 'Split PDF');
    assert.ok(doc.querySelector('#drop'));
    assert.ok(doc.querySelector('form')?.dataset.ready);

    const firstPicker = doc.querySelector('#picker');
    for (const selector of ['.editor > .toolicon', '.editor > h1']) {
      const track = calls.find(c => c.el === doc.querySelector(selector));
      assert.match(track.keyframes[0].transform, /translate3d\(-125px, 2\d+px, 0\) scale\(0\.5\)/);
      assert.equal(track.keyframes[1].transform, 'none');
    }

    // Neighbor cards slid left/right away from the clicked Split PDF card.
    const mergeExit = calls.find((c) => c.el === cards[0]);
    const orgExit = calls.find((c) => c.el === cards[2]);
    assert.match(mergeExit.keyframes[1].transform, /translate3d\(-/);
    assert.match(orgExit.keyframes[1].transform, /translate3d\((?!-)/);

    // Dropzone and footer entered upward from bottom.
    const dropEnter = calls.find((c) => c.el.id === 'drop');
    const footerEnter = calls.filter((c) => c.el.tagName === 'FOOTER').at(-1);
    assert.equal(dropEnter.keyframes[0].transform, `translate3d(0, ${window.innerHeight}px, 0)`);
    assert.match(footerEnter.keyframes[0].transform, /translate3d\(0,\s*100%,\s*0\)/);

    // Home hero stylesheet removed after transition.
    assert.equal(
      [...doc.head.querySelectorAll('style')].some(
        (s) => s.textContent.includes('#grid') && !s.textContent.includes('.editor'),
      ),
      false,
    );

    async function traverse(direction) {
      const popped = new Promise(resolve => window.addEventListener('popstate', resolve, { once: true }));
      window.history[direction]();
      await popped;
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    calls.length = 0;
    await traverse('back');
    assert.equal(doc.querySelector('#main'), home);
    assert.equal(doc.querySelector('#query').value, 'split');
    assert.equal(doc.activeElement, splitCard);
    assert.equal(doc.querySelector('.editor'), null);
    assert.ok(calls.some(c => c.el.id === 'drop' && c.options.direction === 'reverse'));
    assert.ok(calls.some(c => c.el === cards[0] && c.options.direction === 'reverse'));
    checkMetadata('/en/');
    await traverse('forward');
    assert.notEqual(doc.querySelector('#picker'), firstPicker);
    assert.equal(doc.querySelector('form').dataset.ready, '1');
    assert.equal(typeof doc.querySelector('#picker').onchange, 'function');
    checkMetadata('/en/split-pdf/');
    await traverse('back');
    await transitionToTool(cards[0]);
    assert.equal(doc.querySelector('.editor').dataset.tool, 'merge');
    assert.equal(typeof doc.querySelector('#picker').onchange, 'function');
    checkMetadata('/en/merge-pdf/');
    await traverse('back');
    assert.equal(doc.querySelector('#main'), home);
  } finally {
    dom.window.close();
    globalThis.fetch = prevFetch;
    delete globalThis.document;
    delete globalThis.window;
    delete globalThis.DOMParser;
    delete globalThis.getComputedStyle;
    delete globalThis.location;
    delete globalThis.history;
  }
});
