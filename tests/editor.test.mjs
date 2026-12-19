import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { PDFDocument, PDFName } from 'pdf-lib';
import { unzipSync } from 'fflate';
import { createCanvas } from '@napi-rs/canvas';
import { organize } from '../src/lib/organizer.ts';
import { renderPages } from '../src/lib/raster.ts';
import * as pdfjsWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';

const doc = await PDFDocument.create();
doc.addPage();
const one = new File([await doc.save()], 'one.pdf');
doc.addPage();
doc.addPage();
const three = new File([await doc.save()], 'three.pdf');
const broken = new File(['%PDF-1.4\nbroken'], 'broken.pdf');
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
let opened = 0;
async function until(done) {
  for (let i = 0; i < 500 && !done(); i++) await tick();
  assert.ok(done(), 'Editor failed to settle');
}
async function open(slug) {
  const dom = new JSDOM(readFileSync('dist/en/' + slug + '/index.html', 'utf8'), {
    url: 'https://pdfwerk.de/',
  });
  const { window } = dom;
  const $ = (s) => window.document.querySelector(s);
  globalThis.document = window.document;
  globalThis.pdfjsWorker = pdfjsWorker;
  // Back the built preview and sign controls with a native test canvas.
  window.HTMLCanvasElement.prototype.getContext = function () {
    const el = this;
    if (el._context) return el._context;
    const backing = createCanvas(el.width, el.height);
    el._backing = backing;
    const context = backing.getContext('2d');
    const wrapped = new Proxy(context, {
      get(obj, key) {
        if (key === 'drawImage') return (img, ...args) => {
          if (img instanceof window.HTMLCanvasElement) img.getContext('2d');
          return obj.drawImage(img._backing ?? img, ...args);
        };
        const val = Reflect.get(obj, key, obj);
        return typeof val === 'function' ? val.bind(obj) : val;
      },
      set(obj, key, value) {
        return Reflect.set(obj, key, value, obj);
      },
    });
    el._context = wrapped;
    return wrapped;
  };
  window.HTMLCanvasElement.prototype.toBlob = function (fn) {
    fn(new Blob([this._backing.toBuffer('image/png')]));
  };
  const create = document.createElement.bind(document);
  document.createElement = (tag, ...args) => {
    if (tag !== 'canvas') return create(tag, ...args);
    const canvas = createCanvas(1, 1);
    canvas.setAttribute = () => {};
    return canvas;
  };
  const script = $('script[type=module][src]');
  await import('../dist' + script.getAttribute('src') + '?tool=' + slug + '&run=' + ++opened);
  const drop = async (...files) => {
    const e = new window.Event('drop', { cancelable: true });
    Object.defineProperty(e, 'dataTransfer', { value: { files } });
    $('#drop').dispatchEvent(e);
    await until(() => !$('fieldset').disabled);
  };
  const run = async () => {
    $('form').dispatchEvent(new window.Event('submit', { cancelable: true }));
    await until(() => !$('fieldset').disabled);
  };
  function close() {
    $('#files button:last-child')?.click();
    window.close();
    delete globalThis.document;
    delete globalThis.pdfjsWorker;
  }
  return { $, drop, run, close, window };
}

test('Download drops from the operation button on each successful run and respects reduced motion', async () => {
  const { $, drop, run, close, window } = await open('merge-pdf');
  try {
    const link = $('#save');
    const tracks = [];
    link.animate = (frames) => tracks.push(frames);
    $('#merge-submit').getBoundingClientRect = () => new window.DOMRect(0, 100, 300, 54);
    link.getBoundingClientRect = () => new window.DOMRect(0, 202, 300, 54);
    await drop(one);
    await run();
    assert.equal(tracks.length, 0);
    await drop(three);
    await run();
    assert.equal(tracks.length, 1);
    assert.match(tracks[0][0].transform, /translateY\(-102px\)/);
    assert.equal(tracks[0].at(-1).transform, 'none');
    assert.equal(window.document.activeElement, link);
    await run();
    assert.equal(tracks.length, 2);
    window.matchMedia = () => ({ matches: true });
    await run();
    assert.equal(tracks.length, 2);
    assert.ok(!link.hidden && link.href.startsWith('blob:'));
  } finally {
    close();
  }
});

test('Built Split PDF replaces failed inputs, rejects multiple drops and downloads only the latest PDF', async () => {
  const { $, drop, run, close, window } = await open('split-pdf');
  try {
    await drop(one, three);
    assert.match($('#message').textContent, /one PDF/);
    assert.equal($('#files').childElementCount, 0);
    await drop(broken);
    await run();
    assert.ok($('#save').hidden);
    assert.equal($('footer').hidden, false);
    await drop(three);
    assert.equal($('footer').hidden, true);
    assert.equal($('#files').childElementCount, 1);
    assert.equal($('#files span').textContent, 'three.pdf');
    // Default download option is merged PDF
    assert.equal($('[name=splitDownload]').value, 'merged');
    const customInputs = () => [...window.document.querySelectorAll('#split-ranges input[type=number]')];
    customInputs()[1].value = '2';
    customInputs()[1].dispatchEvent(new window.Event('input'));
    $('#add-range').click();
    await run();
    assert.ok(!$('#save').hidden, $('#message').textContent);
    assert.equal($('#save').download, 'PDFWerk-split.pdf');
    const mergedDoc = await PDFDocument.load(
      await (await fetch($('#save').getAttribute('href'))).arrayBuffer(),
    );
    assert.equal(mergedDoc.getPageCount(), 3);
    // Separate PDFs (ZIP archive) download option
    $('[name=splitDownload]').value = 'zip';
    $('[name=splitDownload]').dispatchEvent(new window.Event('change'));
    await run();
    assert.ok(!$('#save').hidden, $('#message').textContent);
    assert.equal($('#save').download, 'PDFWerk-split.zip');
    const rangeZip = unzipSync(
      new Uint8Array(await (await fetch($('#save').getAttribute('href'))).arrayBuffer()),
    );
    assert.deepEqual(Object.keys(rangeZip), ['range-001-p1-2.pdf', 'range-002-p3-3.pdf']);
    // Fixed range mode into ZIP
    $('[data-range-mode="fixed"]').click();
    $('[name=fixedStep]').value = '2';
    $('[name=fixedStep]').dispatchEvent(new window.Event('input'));
    $('[name=splitDownload]').value = 'zip';
    $('[name=splitDownload]').dispatchEvent(new window.Event('change'));
    await run();
    const fixedZip = unzipSync(
      new Uint8Array(await (await fetch($('#save').getAttribute('href'))).arrayBuffer()),
    );
    assert.equal(Object.keys(fixedZip).length, 2);
    // Pages mode (all pages into separate PDFs)
    $('[data-split-tab="pages"]').click();
    await run();
    assert.ok(!$('#save').hidden, $('#message').textContent);
    const bytes = await (await fetch($('#save').getAttribute('href'))).arrayBuffer();
    assert.equal(Object.keys(unzipSync(new Uint8Array(bytes))).length, 3);
    await drop(one);
    assert.equal($('#files span').textContent, 'one.pdf');
    assert.ok($('#save').hidden);
    assert.equal($('#save').hasAttribute('href'), false);
    $('#files button:last-child').click();
    assert.equal($('footer').hidden, false);
  } finally {
    close();
  }
});
test('Built Split PDF selects all pages initially and toggles individual pages on click', async () => {
  const { $, drop, run, close, window } = await open('split-pdf');
  try {
    await drop(three);
    const thumbs = () => [...window.document.querySelectorAll('#split-page-list .split-thumb')];
    assert.equal(thumbs().length, 3);
    assert.equal($('#split-page-list .split-more').textContent, 'Show more');
    $('#split-page-list .split-more').click();
    assert.equal($('#split-page-list .split-more'), null);
    assert.deepEqual(
      thumbs().map((el) => el.getAttribute('aria-pressed')),
      ['true', 'true', 'true'],
    );
    // Clicking page 2 unselects only page 2 while keeping pages 1 and 3 selected
    thumbs()[1].click();
    assert.equal($('[data-split-tab="pages"]').getAttribute('aria-selected'), 'true');
    assert.equal($('[name=splitPages]').value, '1, 3');
    assert.deepEqual(
      thumbs().map((el) => el.getAttribute('aria-pressed')),
      ['true', 'false', 'true'],
    );
    await run();
    assert.ok(!$('#save').hidden, $('#message').textContent);
    assert.equal($('#save').download, 'PDFWerk-split.pdf');
    const mergedSelected = await PDFDocument.load(
      await (await fetch($('#save').getAttribute('href'))).arrayBuffer(),
    );
    assert.equal(mergedSelected.getPageCount(), 2);
    $('[name=splitDownload]').value = 'zip';
    $('[name=splitDownload]').dispatchEvent(new window.Event('change'));
    await run();
    const files = unzipSync(
      new Uint8Array(await (await fetch($('#save').getAttribute('href'))).arrayBuffer()),
    );
    assert.deepEqual(Object.keys(files), ['page-001.pdf', 'page-003.pdf']);
    // Unselecting remaining pages prevents empty submission, and clicking re-selects
    thumbs()[0].click();
    thumbs()[2].click();
    assert.equal($('[name=splitPages]').value, '');
    assert.deepEqual(
      thumbs().map((el) => el.getAttribute('aria-pressed')),
      ['false', 'false', 'false'],
    );
    await run();
    assert.ok($('#save').hidden);
    assert.match($('#message').textContent, /at least one page/i);
    thumbs()[1].click();
    assert.equal($('[name=splitPages]').value, '2');
    // Re-selecting all pages automatically shifts back to the Range option
    thumbs()[0].click();
    thumbs()[2].click();
    assert.equal($('[data-split-tab="range"]').getAttribute('aria-selected'), 'true');
    assert.equal($('[data-range-mode="custom"]').getAttribute('aria-pressed'), 'true');
    const rangeInputs = [...window.document.querySelectorAll('#split-ranges input[type=number]')];
    assert.deepEqual(
      rangeInputs.map((inp) => inp.value),
      ['1', '3'],
    );
    assert.deepEqual(
      thumbs().map((el) => el.getAttribute('aria-pressed')),
      ['true', 'true', 'true'],
    );
  } finally {
    close();
  }
});
test('Built Split PDF reveals pages in batches of 20 with Show more', async () => {
  const { $, drop, close, window } = await open('split-pdf');
  try {
    const long = await PDFDocument.create();
    for (let i = 0; i < 45; i += 1) long.addPage();
    await drop(new File([await long.save()], '45-pages.pdf'));
    const cards = () => [...window.document.querySelectorAll('#split-page-list .split-thumb')];
    const more = () => window.document.querySelector('#split-page-list .split-more');
    assert.equal(cards().length, 5);
    assert.ok(more());
    more().click();
    assert.equal(cards().length, 20);
    assert.ok(more());
    more().click();
    assert.equal(cards().length, 40);
    assert.ok(more());
    more().click();
    assert.equal(cards().length, 45);
    assert.equal(more(), null);
  } finally {
    close();
  }
});
test('Built Merge PDF shows workspace on first file, supports + add button, drag-reorder and preserves queue', async () => {
  const { $, drop, run, close, window } = await open('merge-pdf');
  try {
    await drop(three);
    assert.ok($('.editor').classList.contains('has-file'));
    assert.ok($('.editor').classList.contains('has-workspace'));
    assert.equal($('footer').hidden, true);
    assert.equal($('#merge-count').textContent, '1');
    assert.equal($('#merge-hint').hidden, false);
    assert.equal($('#merge-submit').disabled, true);
    assert.equal($('#merge-grid').childElementCount, 1);

    let pickerClicked = false;
    $('#picker').addEventListener('click', () => (pickerClicked = true));
    $('#merge-add').click();
    assert.equal(pickerClicked, true);

    await drop(one);
    await drop(new File([], 'zero.pdf'));
    assert.match($('#message').textContent, /empty/);
    assert.equal($('#files').childElementCount, 2);
    assert.equal($('#merge-count').textContent, '2');
    assert.equal($('#merge-hint').hidden, true);
    assert.equal($('#merge-submit').disabled, false);

    // Drag card 2 (one.pdf) onto card 1 (three.pdf) to reorder
    const cards = () => [...window.document.querySelectorAll('#merge-grid .merge-card')];
    assert.deepEqual(
      cards().map((c) => c.querySelector('.merge-name').textContent),
      ['three.pdf', 'one.pdf'],
    );
    cards()[1].dispatchEvent(new window.Event('dragstart', { bubbles: true, cancelable: true }));
    cards()[0].dispatchEvent(new window.Event('dragover', { bubbles: true, cancelable: true }));
    cards()[0].dispatchEvent(new window.Event('drop', { bubbles: true, cancelable: true }));
    cards()[1].dispatchEvent(new window.Event('dragend', { bubbles: true }));
    assert.deepEqual(
      cards().map((c) => c.querySelector('.merge-name').textContent),
      ['one.pdf', 'three.pdf'],
    );

    assert.equal($('#merge-compress'), null);
    assert.equal($('.merge-controls-pane select'), null);
    await run();
    assert.ok(!$('#save').hidden, $('#message').textContent);
    assert.equal($('#save').nextElementSibling, null);
    assert.equal($('#merge-compress'), null);
    assert.equal(window.document.querySelectorAll('#save').length, 1);
    assert.ok($('.merge-controls-pane').contains($('#save')));
    assert.ok($('.merge-controls-pane').contains($('#message')));
    assert.equal($('.merge-pane').contains($('#save')), false);
    const merged = await PDFDocument.load(
      await (await fetch($('#save').getAttribute('href'))).arrayBuffer(),
    );
    assert.equal(merged.getPageCount(), 4);

    // Removing all cards returns to initial upload screen and hides Download
    cards()[0].querySelector('.merge-card-actions button:last-child').click();
    assert.equal($('#save').hidden, true);
    assert.equal($('#merge-count').textContent, '1');
    assert.equal($('#merge-submit').disabled, true);
    cards()[0].querySelector('.merge-card-actions button:last-child').click();
    assert.equal($('.editor').classList.contains('has-file'), false);
    assert.equal($('footer').hidden, false);
    assert.equal($('#message').parentElement, $('form'));
  } finally {
    close();
  }
});
test('Built Pages per sheet shows single-sheet preview on left, full controls on right and exports configured layout', async () => {
  const { $, drop, run, close, window } = await open('pages-per-sheet');
  try {
    await drop(three);
    assert.ok($('.editor').classList.contains('has-workspace'));
    assert.equal($('footer').hidden, true);
    assert.ok($('.split-pages-pane').contains($('#nup-sheet')));
    assert.equal($('#nup-filename').textContent, 'three.pdf');
    assert.equal($('#nup-page-count').textContent, '3 pages');
    assert.equal($('#nup-caption').textContent, 'Sheet 1 preview · 2×1 on landscape A4');
    assert.equal($('#nup-summary').textContent, '3 pages → 2 sheets');
    assert.equal($('#nup-sheet-nav').hidden, false);
    assert.equal($('#nup-sheet-pos').textContent, '1 / 2');
    await until(() => window.document.querySelectorAll('#nup-grid .nup-slot img').length === 2);

    // Step to sheet 2 in preview
    $('#nup-next-sheet').click();
    assert.equal($('#nup-sheet-pos').textContent, '2 / 2');
    assert.equal($('#nup-caption').textContent, 'Sheet 2 preview · 2×1 on landscape A4');
    assert.equal(window.document.querySelector('#nup-grid .nup-slot:nth-child(1)').dataset.page, '3');
    assert.equal(window.document.querySelector('#nup-grid .nup-slot:nth-child(2)').textContent, '2');
    $('#nup-prev-sheet').click();
    assert.equal($('#nup-sheet-pos').textContent, '1 / 2');

    await run();
    assert.ok(!$('#save').hidden, $('#message').textContent);
    assert.ok($('.split-controls-pane').contains($('#save')));
    const two = await PDFDocument.load(
      await (await fetch($('#save').getAttribute('href'))).arrayBuffer(),
    );
    assert.equal(two.getPageCount(), 2);
    assert.ok(two.getPage(0).getWidth() > two.getPage(0).getHeight());

    // Switch to 9-up portrait A4 and check placeholder grid + density note + empty slot border toggle
    $('[data-nup-preset="9"]').click();
    assert.equal($('#save').hidden, true);
    assert.equal($('#nup-sheet-nav').hidden, true);
    assert.equal($('#nup-caption').textContent, 'Sheet 1 preview · 3×3 on portrait A4');
    assert.match($('#nup-summary').textContent, /3 pages → 1 sheet · at this density/);
    let slots = [...window.document.querySelectorAll('#nup-grid .nup-slot')];
    assert.equal(slots.length, 9);
    assert.equal(slots[0].dataset.page, '1');
    assert.equal(slots[1].dataset.page, '2');
    assert.equal(slots[2].dataset.page, '3');
    assert.equal(slots[3].textContent, '4');
    assert.equal(slots[8].textContent, '9');
    $('[name=nupBorder]').click();
    slots = [...window.document.querySelectorAll('#nup-grid .nup-slot')];
    assert.ok(slots.every((s) => s.classList.contains('has-border')));
    $('[name=nupBorder]').click();
    assert.ok([...window.document.querySelectorAll('#nup-grid .nup-slot')].every((s) => !s.classList.contains('has-border')));

    // Fill order: Down, then across puts pages 1, 2, 3 in column 1 (rows 0, 1, 2 -> grid indices 0, 3, 6)
    $('[data-nup-fill="down"]').click();
    slots = [...window.document.querySelectorAll('#nup-grid .nup-slot')];
    assert.equal(slots[0].dataset.page, '1');
    assert.equal(slots[1].textContent, '4');
    assert.equal(slots[3].dataset.page, '2');
    assert.equal(slots[6].dataset.page, '3');

    // Custom grid + Paper Letter + Landscape + Margin/Gap + Border
    $('[data-nup-preset="custom"]').click();
    assert.equal($('#nup-custom-grid').hidden, false);
    $('[name=nupCols]').value = '3';
    $('[name=nupRows]').value = '1';
    $('[data-nup-paper="letter"]').click();
    $('[data-nup-orient="landscape"]').click();
    $('[data-nup-fill="across"]').click();
    $('[name=nupMargin]').value = '24';
    $('[name=nupGap]').value = '16';
    $('[name=nupBorder]').click();

    assert.equal($('#nup-caption').textContent, 'Sheet 1 preview · 3×1 on landscape Letter');
    slots = [...window.document.querySelectorAll('#nup-grid .nup-slot')];
    assert.equal(slots.length, 3);
    assert.ok(slots.every((s) => s.classList.contains('has-border')));
    $('[name=nupBorder]').click();
    assert.ok([...window.document.querySelectorAll('#nup-grid .nup-slot')].every((s) => !s.classList.contains('has-border')));
    $('[name=nupBorder]').click();
    assert.ok([...window.document.querySelectorAll('#nup-grid .nup-slot')].every((s) => s.classList.contains('has-border')));

    await run();
    assert.equal($('#save').hidden, false, $('#message').textContent);
    const customPdf = await PDFDocument.load(
      await (await fetch($('#save').getAttribute('href'))).arrayBuffer(),
    );
    assert.equal(customPdf.getPageCount(), 1);
    assert.deepEqual([customPdf.getPage(0).getWidth(), customPdf.getPage(0).getHeight()], [792, 612]);
    assert.equal(window.document.querySelectorAll('#save').length, 1);

    $('#nup-clear').click();
    assert.equal($('.editor').classList.contains('has-workspace'), false);
  } finally {
    close();
  }
});
test('Built Crop & resize PDF shows eight handles, keeps crops per page, applies to all pages and exports', async () => {
  const { $, drop, run, close, window } = await open('crop-pdf');
  try {
    await drop(three);
    assert.ok($('.editor').classList.contains('has-workspace'));
    assert.equal($('footer').hidden, true);
    await until(() => $('#crop-caption').textContent.includes('Page 1 of 3'));
    assert.equal($('#crop-filename').textContent, 'three.pdf');
    assert.equal($('#crop-page-count').textContent, '3 pages');
    assert.equal($('#crop-page-pos').textContent, '1 / 3');
    assert.equal($('#crop-prev-page').disabled, true);
    assert.equal($('#crop-next-page').disabled, false);
    assert.equal(window.document.querySelectorAll('[data-crop-handle]').length, 8);
    assert.ok($('.split-pages-pane').contains($('#crop-page')));
    assert.ok($('.split-controls-pane').contains($('#crop-submit')));

    const setMargins = (top, right, bottom, left) => {
      $('[name=cropTop]').value = String(top);
      $('[name=cropRight]').value = String(right);
      $('[name=cropBottom]').value = String(bottom);
      $('[name=cropLeft]').value = String(left);
      $('[name=cropLeft]').dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    setMargins(10, 20, 10, 20);
    assert.equal($('#crop-box').style.left, '20%');
    assert.equal($('#crop-box').style.top, '10%');
    assert.equal($('#crop-box').style.width, '60%');
    assert.equal($('#crop-box').style.height, '80%');
    assert.match($('#crop-summary').textContent, /Page 1: 40% width and 20% height removed/);

    $('#crop-apply-all').click();
    assert.match($('#crop-summary').textContent, /3 of 3 pages cropped/);
    $('#crop-next-page').click();
    assert.equal($('#crop-page-pos').textContent, '2 / 3');
    assert.equal($('[name=cropLeft]').value, '20');
    assert.equal($('[name=cropTop]').value, '10');
    assert.equal($('#crop-box').style.width, '60%');

    setMargins(0, 0, 0, 0);
    assert.equal($('#crop-box').style.width, '100%');
    assert.doesNotMatch($('#crop-summary').textContent, /Page 2: /);
    $('#crop-prev-page').click();
    assert.equal($('[name=cropLeft]').value, '20');
    assert.equal($('#crop-page-pos').textContent, '1 / 3');
    $('#crop-apply-all').click();

    await run();
    assert.ok(!$('#save').hidden, $('#message').textContent);
    assert.ok($('.split-controls-pane').contains($('#save')));
    const cropped = await PDFDocument.load(
      await (await fetch($('#save').getAttribute('href'))).arrayBuffer(),
    );
    assert.equal(cropped.getPageCount(), 3);
    for (const page of cropped.getPages()) {
      assert.ok(Math.abs(page.getWidth() - 595.28 * 0.6) < 0.1);
      assert.ok(Math.abs(page.getHeight() - 841.89 * 0.8) < 0.1);
    }

    // Resize mode: custom millimetre size, proportions unlocked
    $('[data-crop-tab="resize"]').click();
    assert.equal($('#crop-crop-panel').hidden, true);
    assert.equal($('#crop-resize-panel').hidden, false);
    assert.equal($('#crop-submit').textContent, 'Download resized PDF');
    assert.equal($('#save').hidden, true);
    $('[name=resizeLock]').click();
    $('[name=resizeWidth]').value = '100';
    $('[name=resizeWidth]').dispatchEvent(new window.Event('input', { bubbles: true }));
    $('[name=resizeHeight]').value = '100';
    $('[name=resizeHeight]').dispatchEvent(new window.Event('input', { bubbles: true }));
    await run();
    assert.ok(!$('#save').hidden, $('#message').textContent);
    const resized = await PDFDocument.load(
      await (await fetch($('#save').getAttribute('href'))).arrayBuffer(),
    );
    for (const page of resized.getPages()) {
      assert.ok(Math.abs(page.getWidth() - 283.46) < 0.1);
      assert.ok(Math.abs(page.getHeight() - 283.46) < 0.1);
    }

    $('#crop-clear').click();
    assert.equal($('.editor').classList.contains('has-workspace'), false);
    assert.equal($('footer').hidden, false);
  } finally {
    close();
  }
});
test('Built Watermark PDF shows preview on left, toolbar on right, updates live preview and exports customized PDF', async () => {
  const { $, drop, run, close, window } = await open('watermark-pdf');
  try {
    assert.equal($('#settings').hidden, true);
    await drop(three);
    assert.ok($('.editor').classList.contains('has-file'));
    assert.ok($('.editor').classList.contains('has-workspace'));
    assert.equal($('footer').hidden, true);
    assert.equal($('#wm-filename').textContent, 'three.pdf');
    assert.equal($('#wm-page-count').textContent, '3 pages');

    const pages = () => [...window.document.querySelectorAll('#wm-pages .wm-page')];
    assert.equal(pages().length, 3);
    assert.ok($('.wm-pane').contains($('#wm-pages')));
    assert.ok($('.wm-controls-pane').contains($('#wm-submit')));
    assert.ok($('.wm-controls-pane').contains($('#save')));

    const fontOpts = [...window.document.querySelectorAll('#wm-font-menu [data-wm-font]')];
    assert.deepEqual(
      fontOpts.map((o) => o.textContent.trim()),
      [
        'Arial',
        'Impact',
        'Arial unicode ms',
        'Verdana',
        'Courier',
        'Comic',
        'Times new roman',
        'Lohit marathi',
        'Lohit devanagari',
      ],
    );
    assert.ok(fontOpts.every((o) => o.style.fontFamily.length > 0));
    assert.match(
      window.document.querySelector('[data-wm-font="courier"]').style.fontFamily,
      /Courier/,
    );
    assert.equal($('#wm-font-menu').hidden, true);
    $('#wm-font-btn').click();
    assert.equal($('#wm-font-menu').hidden, false);
    $('[data-wm-font="impact"]').click();
    assert.equal($('#wm-font-menu').hidden, true);
    assert.equal($('#wm-font-label').textContent, 'Impact');
    assert.match($('#wm-font-label').style.fontFamily, /Impact/);
    assert.match(pages()[0].querySelector('.wm-mark').style.fontFamily, /Impact/);

    // Live text formatting, position grid, mosaic, and page range update left preview
    $('#wm-text').value = 'Confidential';
    $('#wm-text').dispatchEvent(new window.Event('input', { bubbles: true }));
    $('#wm-bold').click();
    $('#wm-italic').click();
    $('#wm-underline').click();
    $('#wm-color').value = '#e8131d';
    $('#wm-color').dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(pages()[0].querySelectorAll('.wm-mark').length, 1);
    assert.equal(pages()[0].querySelector('.wm-mark').textContent, 'Confidential');
    assert.equal(pages()[0].querySelector('.wm-mark').style.fontWeight, '700');
    assert.equal(pages()[0].querySelector('.wm-mark').style.fontStyle, 'italic');
    assert.equal(pages()[0].querySelector('.wm-mark').style.textDecoration, 'underline');

    // Selecting top-left grid cell unchecks mosaic and moves mark
    $('[data-wm-pos="0"]').click();
    assert.equal($('[data-wm-pos="0"]').getAttribute('aria-pressed'), 'true');
    assert.equal(pages()[0].querySelector('.wm-mark').style.left, '18%');
    assert.equal(pages()[0].querySelector('.wm-mark').style.top, '18%');

    // Enabling Mosaic tiles 9 marks per active page
    $('#wm-mosaic').click();
    assert.equal(pages()[0].querySelectorAll('.wm-mark').length, 9);

    // Setting page range 2..3 dims page 1 and removes its watermark preview
    $('#wm-from').value = '2';
    $('#wm-from').dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal(pages()[0].classList.contains('is-outside'), true);
    assert.equal(pages()[0].querySelectorAll('.wm-mark').length, 0);
    assert.equal(pages()[1].classList.contains('is-outside'), false);
    assert.equal(pages()[1].querySelectorAll('.wm-mark').length, 9);

    // Choosing Under layer and running Add watermark produces downloadable PDF
    $('[data-wm-layer="under"]').click();
    $('#wm-rotation').value = '45';
    $('#wm-rotation').dispatchEvent(new window.Event('change', { bubbles: true }));
    await run();
    assert.equal($('#save').hidden, false, $('#message').textContent);
    assert.equal($('#save').download, 'PDFWerk-watermark.pdf');
    const outTextPdf = await PDFDocument.load(
      await (await fetch($('#save').getAttribute('href'))).arrayBuffer(),
    );
    assert.equal(outTextPdf.getPageCount(), 3);
    assert.equal(outTextPdf.getPage(0).node.Contents(), undefined);
    assert.ok(outTextPdf.getPage(1).node.Contents().size() >= 1);
    assert.ok(outTextPdf.getPage(2).node.Contents().size() >= 1);

    // Switching to Place image tab disables submit until image is chosen
    $('[data-wm-tab="image"]').click();
    assert.equal($('#wm-text-panel').hidden, true);
    assert.equal($('#wm-image-panel').hidden, false);
    assert.equal($('#wm-submit').disabled, true);

    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=',
      'base64',
    );
    const imgFile = new File([png], 'logo.png', { type: 'image/png' });
    Object.defineProperty($('#wm-image-input'), 'files', { value: [imgFile], configurable: true });
    $('#wm-image-input').dispatchEvent(new window.Event('change', { bubbles: true }));
    await until(() => !$('#wm-submit').disabled);
    assert.equal($('#wm-image-name').textContent, 'logo.png');
    assert.equal(pages()[1].querySelectorAll('.wm-mark.is-image').length, 9);

    await run();
    assert.equal($('#save').hidden, false, $('#message').textContent);
    const outImgPdf = await PDFDocument.load(
      await (await fetch($('#save').getAttribute('href'))).arrayBuffer(),
    );
    assert.equal(outImgPdf.getPageCount(), 3);

    // Adding a second PDF via + button updates count badge, dropdown, and per-PDF action list (no ZIP)
    assert.equal($('#wm-count').textContent, '1');
    assert.equal($('#wm-submit-all'), null);
    assert.equal($('#wm-pdf-list').hidden, true);
    let wmAddClicked = false;
    $('#wm-add-input').addEventListener('click', () => (wmAddClicked = true));
    $('#wm-add').click();
    assert.equal(wmAddClicked, true);
    // Simulate a real browser live FileList that empties when addInput.value = '' is set
    let liveAddFiles = [one];
    const addInp = $('#wm-add-input');
    Object.defineProperty(addInp, 'files', { get: () => liveAddFiles, configurable: true });
    Object.defineProperty(addInp, 'value', { set: (v) => { if (v === '') liveAddFiles = []; }, configurable: true });
    addInp.dispatchEvent(new window.Event('change', { bubbles: true }));
    await until(() => $('#wm-count').textContent === '2');
    assert.equal($('#wm-pdf-list').hidden, false);
    const items = () => [...window.document.querySelectorAll('#wm-pdf-list .wm-pdf-item')];
    assert.equal(items().length, 2);
    // three.pdf was already watermarked before adding one.pdf, so its Download remains available
    assert.equal(items()[0].querySelector('.wm-pdf-dl').hidden, false);
    assert.equal(items()[1].querySelector('.wm-pdf-dl').hidden, true);
    const fileOpts = [...window.document.querySelectorAll('#wm-file-menu [data-wm-file]')];
    assert.deepEqual(
      fileOpts.map((o) => o.textContent.trim()),
      ['three.pdf', 'one.pdf'],
    );

    // Switching to one.pdf hides #save (not yet watermarked), loads 1 page with independent defaults
    $('#wm-file-btn').click();
    assert.equal($('#wm-file-menu').hidden, false);
    $('[data-wm-file="1"]').click();
    assert.equal($('#wm-file-menu').hidden, true);
    assert.equal($('#wm-filename').textContent, 'one.pdf');
    assert.equal($('#wm-page-count').textContent, '1 page');
    assert.equal($('#save').hidden, true);
    assert.equal(pages().length, 1);
    assert.equal($('#wm-text').value, 'PDFWerk');
    assert.equal($('#wm-font-label').textContent, 'Arial');
    $('#wm-text').value = 'SecondOnly';
    $('#wm-text').dispatchEvent(new window.Event('input', { bubbles: true }));

    // Watermark one.pdf via its own row Add watermark button and download separately
    const reveals = [];
    window.HTMLAnchorElement.prototype.animate = function () { reveals.push(this); };
    items()[1].querySelector('.wm-pdf-apply').click();
    await until(() => !$('fieldset').disabled);
    assert.equal($('#save').hidden, false, $('#message').textContent);
    assert.equal($('#save').download, 'PDFWerk-one.pdf');
    assert.equal(items()[1].querySelector('.wm-pdf-dl').hidden, false);
    assert.equal(items()[1].querySelector('.wm-pdf-dl').download, 'PDFWerk-one.pdf');
    assert.equal(window.document.activeElement, items()[1].querySelector('.wm-pdf-dl'));
    assert.ok(reveals.includes(items()[1].querySelector('.wm-pdf-dl')));
    assert.ok(reveals.includes($('#save')));
    assert.equal(reveals.length, 2);
    const outSecondPdf = await PDFDocument.load(
      await (await fetch(items()[1].querySelector('.wm-pdf-dl').getAttribute('href'))).arrayBuffer(),
    );
    assert.equal(outSecondPdf.getPageCount(), 1);

    // Switching back to three.pdf restores its own Download button and customized settings
    $('#wm-file-btn').click();
    $('[data-wm-file="0"]').click();
    assert.equal($('#wm-filename').textContent, 'three.pdf');
    assert.equal(pages().length, 3);
    assert.equal($('#wm-image-name').textContent, 'logo.png');
    assert.equal($('#save').hidden, false);
    // Re-applying three.pdf via its row Add watermark sets PDFWerk-three.pdf and preserves one.pdf's Download
    items()[0].querySelector('.wm-pdf-apply').click();
    await until(() => !$('fieldset').disabled);
    assert.equal(items()[0].querySelector('.wm-pdf-dl').download, 'PDFWerk-three.pdf');
    assert.equal(items()[1].querySelector('.wm-pdf-dl').hidden, false);

    // Editing three.pdf clears only three.pdf's Download while keeping one.pdf's Download intact
    $('#wm-mosaic').click();
    assert.equal($('#save').hidden, true);
    assert.equal(items()[0].querySelector('.wm-pdf-dl').hidden, true);
    assert.equal(items()[1].querySelector('.wm-pdf-dl').hidden, false);

    // Removing active PDF drops count back to 1 (one.pdf), hides per-PDF list, and preserves one.pdf's Download
    $('#wm-clear').click();
    assert.equal($('#wm-count').textContent, '1');
    assert.equal($('#wm-pdf-list').hidden, true);
    assert.equal($('#wm-filename').textContent, 'one.pdf');
    assert.equal($('#save').hidden, false);
    $('#wm-clear').click();
    assert.equal($('.editor').classList.contains('has-file'), false);
    assert.equal($('footer').hidden, false);
  } finally {
    close();
  }
});

test('Built Organize PDF removes unreadable input and hides settings', async () => {
  const { $, drop, close } = await open('organize-pdf');
  try {
    await drop(broken);
    assert.equal($('#files').childElementCount, 0);
    assert.ok($('#settings').hidden);
    assert.ok($('#message').textContent.length);
  } finally {
    close();
  }
});
test('Built Organize PDF supports drag-and-drop page reordering and saves new order', async () => {
  const { $, drop, run, close, window } = await open('organize-pdf');
  try {
    const distinct = await PDFDocument.create();
    distinct.addPage([100, 500]);
    distinct.addPage([200, 500]);
    distinct.addPage([300, 500]);
    await drop(new File([await distinct.save()], 'distinct.pdf'));
    const cards = () => [...window.document.querySelectorAll('#page-order li')];
    assert.equal(cards().length, 3, $('#message').textContent);
    assert.ok(cards().every((li) => li.draggable));
    const drag = (fromEl, toEl) => {
      fromEl.dispatchEvent(new window.Event('dragstart', { bubbles: true, cancelable: true }));
      toEl.dispatchEvent(new window.Event('dragover', { bubbles: true, cancelable: true }));
      toEl.dispatchEvent(new window.Event('drop', { bubbles: true, cancelable: true }));
      fromEl.dispatchEvent(new window.Event('dragend', { bubbles: true }));
    };
    // Drag page 1 onto page 3 -> [2, 3, 1]
    drag(cards()[0], cards()[2]);
    assert.deepEqual(
      cards().map((li) => li.dataset.page),
      ['2', '3', '1'],
    );
    // Drag page 1 (now at end) onto page 2 (first) -> [1, 2, 3]? Let's drag index 1 (page 3) onto index 0 (page 2) -> [3, 2, 1]
    drag(cards()[1], cards()[0]);
    assert.deepEqual(
      cards().map((li) => li.dataset.page),
      ['3', '2', '1'],
    );
    await run();
    assert.ok(!$('#save').hidden, $('#message').textContent);
    const outDoc = await PDFDocument.load(
      await (await fetch($('#save').getAttribute('href'))).arrayBuffer(),
    );
    assert.deepEqual(
      outDoc.getPages().map((p) => p.getWidth()),
      [300, 200, 100],
    );
  } finally {
    close();
  }
});
test('Sign PDF draws with the mouse and exports the signature where its box was dragged', async () => {
  const { $, drop, run, close, window } = await open('sign-pdf');
  try {
    await drop(one);
    const pad = $('#signature');
    const mark = $('#mark');
    const preview = $('#preview');
    const pointer = (target, type, x, y) => target.dispatchEvent(new window.PointerEvent(type, {
      bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true,
      clientX: x, clientY: y, buttons: type === 'pointerup' ? 0 : 1,
    }));
    pad.getBoundingClientRect = () => new window.DOMRect(10, 20, 320, 120);
    preview.getBoundingClientRect = () => new window.DOMRect(100, 50, 500, 707);
    const ink = (canvas, x, y) => canvas.getContext('2d').getImageData(x, y, 1, 1).data[3];

    // No pointer capture support in this DOM. A stroke must still reach both canvases.
    pointer(pad, 'pointerdown', 50, 80);
    pointer(pad, 'pointermove', 290, 80);
    pointer(pad, 'pointerup', 290, 80);
    pointer(pad, 'pointermove', 290, 140);
    assert.ok(ink(pad, pad.width / 2, pad.height / 2));
    assert.ok(ink(mark, mark.width / 2, mark.height / 2));
    assert.equal(ink(pad, pad.width * 7 / 8, pad.height * 3 / 4), 0);
    await run();
    assert.ok(!$('#save').hidden, $('#message').textContent);

    // Clicking on the page must neither place the signature nor discard the download.
    $('#page').dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientX: 110, clientY: 60 }));
    assert.equal($('[name=x], [name=y], .coordinates'), null);
    assert.equal(parseFloat(mark.style.left), 36);
    assert.ok(!$('#save').hidden);
    // Grab the box off-center, move 103 px right and 141 px up, then release outside it.
    pointer(mark, 'pointerdown', 300, 400);
    pointer(preview, 'pointermove', 390, 280);
    assert.ok(Math.abs(parseFloat(mark.style.left) * 5 - 270) < 0.1);
    pointer(preview, 'pointerup', 403, 259);
    pointer(preview, 'pointermove', 10, 10);
    assert.ok(Math.abs(parseFloat(mark.style.left) * 5 - (180 + 103)) < 0.1);
    const centerY = parseFloat(mark.style.top) * 7.07 + (140 * mark.height / mark.width) / 2;
    assert.ok(Math.abs(centerY - (707 / 2 - 141)) < 0.2);
    assert.ok($('#save').hidden);
    await run();
    const pdf = await (await fetch($('#save').href)).blob();
    await renderPages(pdf, 1, 1414, async canvas => {
      const ctx = canvas.getContext('2d');
      assert.ok(ctx.getImageData(706, 425, 1, 1).data[0] < 200, 'ink at the dragged position');
      assert.equal(ctx.getImageData(500, 707, 1, 1).data[0], 255, 'original position is blank');
    });

    pointer(mark, 'pointerdown', 450, 260);
    pointer(preview, 'pointermove', -500, 1500);
    pointer(preview, 'pointercancel', -500, 1500);
    pointer(preview, 'pointermove', 500, 200);
    const visibleWidth = 1 + parseFloat(mark.style.left) / parseFloat(mark.style.width);
    const visibleHeight = (100 - parseFloat(mark.style.top)) / parseFloat(mark.style.height);
    assert.ok(visibleWidth < 1 && visibleHeight < 1, 'dragging can cross both edges');
    assert.ok(Math.abs(visibleWidth * visibleHeight - 0.5) < 1e-8, 'half stays visible at a corner');
    $('#erase').click();
    assert.equal(ink(mark, mark.width / 2, mark.height / 2), 0);
    await run();
    assert.ok($('#save').hidden);
    assert.match($('#message').textContent, /Please sign/);
  } finally {
    close();
  }
});

test('Sign PDF allows exactly half the signature past each edge and can drag it back', async () => {
  const { $, drop, run, close, window } = await open('sign-pdf');
  try {
    const doc = await PDFDocument.create();
    doc.addPage([500, 500]);
    await drop(new File([await doc.save()], 'square.pdf'));
    const pad = $('#signature');
    const mark = $('#mark');
    const preview = $('#preview');
    pad.getBoundingClientRect = () => new window.DOMRect(0, 0, 800, 300);
    preview.getBoundingClientRect = () => new window.DOMRect(0, 0, 500, 500);
    const drag = (target, x, y, dx, dy) => {
      for (const [type, clientX, clientY] of [['pointerdown', x, y], ['pointerup', x + dx, y + dy]]) {
        (type === 'pointerdown' ? target : window).dispatchEvent(new window.PointerEvent(type, {
          bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, clientX, clientY,
        }));
      }
    };
    const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.001, actual + ' expected near ' + expected);
    const box = () => ['left', 'top', 'width', 'height'].map(k => parseFloat(mark.style[k]) * 5);
    drag(pad, 40, 150, 720, 0);
    for (const [dx, dy] of [[0, -1], [0, 1], [1, 0], [-1, 0]]) {
      drag(mark, 250, 250, dx * 1000, dy * 1000);
      const [left, top, width, height] = box();
      near(left + width / 2, 250 + dx * 250);
      near(top + height / 2, 250 + dy * 250);
      drag(mark, 250 + dx * 240, 250 + dy * 240, -dx * 250, -dy * 250);
      near(box()[0], 180);
      near(box()[1], 223.75);
    }
    // Partially over the edge, resizing should preserve the anchored corner.
    drag(mark, 250, 250, -215, 0);
    near(box()[0], -35);
    drag($('.sign-handle[data-corner="se"]'), 105, 276, 80, 30);
    near(box()[0], -35);
    near(box()[2], 220);
    drag(mark, 90, 250, -500, 0);
    near(box()[0], -110);
    const size = $('[name=size]');
    size.value = '40';
    size.dispatchEvent(new window.Event('input', { bubbles: true }));
    near(box()[0], -100);
    mark.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    near(box()[0], -100);
    const before = box();
    $('.sign-pick').click();
    $('.sign-pick').click();
    assert.deepEqual(box(), before);
    await run();
    const pdf = await (await fetch($('#save').href)).blob();
    await renderPages(pdf, 1, 1000, async canvas => {
      const ctx = canvas.getContext('2d');
      const row = Math.round((before[1] + before[3] / 2) * 2);
      const ink = x => ctx.getImageData(x, row - 1, 1, 3).data.some((v, i) => i % 4 === 0 && v < 200);
      assert.ok(ink(0) && ink(170), 'ink extends to the left edge');
      assert.ok(!ink(195) && !ink(300), 'the signature is cropped, not shifted back into the PDF');
    });
  } finally {
    close();
  }
});

test('Sign PDF reuses one signature on selected pages and keeps multiple drawings on one page', async () => {
  const { $, drop, run, close, window } = await open('sign-pdf');
  try {
    await drop(three);
    const pad = $('#signature');
    pad.getBoundingClientRect = () => new window.DOMRect(0, 0, 800, 300);
    const stroke = (x1, y1, x2, y2) => {
      for (const [type, clientX, clientY] of [['pointerdown', x1, y1], ['pointerup', x2, y2]]) {
        pad.dispatchEvent(new window.PointerEvent(type, {
          bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, clientX, clientY,
        }));
      }
    };
    const next = async () => {
      $('#sign-next').click();
      await until(() => !$('fieldset').disabled);
    };
    const page = n => $('#sign-page-list button[value="' + n + '"]');
    const pressed = n => page(n).getAttribute('aria-pressed') === 'true';
    const visible = () => window.document.querySelectorAll('.signature-mark:not([hidden])').length;
    assert.deepEqual([1, 2, 3].map(pressed), [true, false, false]);
    stroke(40, 150, 760, 150);
    page(3).click();
    assert.deepEqual([1, 2, 3].map(pressed), [true, false, true]);
    assert.equal($('#sign-summary').textContent, '1 signature on 2 pages');
    assert.equal($('#sign-link'), null);
    await run();
    const first = await (await fetch($('#save').href)).blob();
    await renderPages(first, null, 1414, async (canvas, n) => {
      const red = canvas.getContext('2d').getImageData(500, 707, 1, 1).data[0];
      assert.equal(red < 200, n !== 2, 'only the selected pages have ink');
    });

    await next();
    assert.equal($('#sign-hint').hidden, false, 'unsigned page starts with a blank pad');
    stroke(400, 20, 400, 280);
    $('#sign-add').click();
    assert.equal(visible(), 2);
    stroke(40, 150, 760, 150);
    assert.equal($('#sign-summary').textContent, '3 signatures on 3 pages');
    const extraCenter = parseFloat($('#mark').style.top) / 100 + 0.28 * 300 / 800 * 1000 / 1414 / 2;
    await next();
    assert.equal(visible(), 1);
    assert.equal($('#sign-title').textContent, 'Signature 1');
    assert.deepEqual([1, 2, 3].map(pressed), [true, false, true]);
    await run();
    assert.ok(!$('#save').hidden, $('#message').textContent);
    const result = await (await fetch($('#save').getAttribute('href'))).blob();
    await renderPages(result, null, 1414, async (canvas, n) => {
      const ink = (x, y) => canvas.getContext('2d').getImageData(x, y, 1, 1).data[0] < 200;
      assert.equal(ink(420, 707), n !== 2, 'first drawing is reused');
      assert.equal(ink(500, 685), n === 2, 'different drawing on page 2');
      assert.equal(ink(500, Math.round(extraCenter * 1414)), n === 2, 'additional drawing on page 2');
    });
    $('.sign-entry:nth-child(3) .sign-pick').click();
    assert.equal($('[name=page]').value, '3');
    assert.equal(visible(), 2);
    assert.equal($('#sign-page-list-3 button[value="3"]').getAttribute('aria-pressed'), 'true');
    $('#sign-remove').click();
    assert.equal(visible(), 1);
    assert.equal($('#save').hidden, true);
    assert.equal($('#sign-summary').textContent, '2 signatures on 3 pages');
    await drop(one);
    assert.equal($('#sign-page-list').childElementCount, 1);
    assert.ok($('#sign-range-field').hidden && $('#sign-list').childElementCount === 1 && $('#sign-summary').hidden);
    assert.equal(visible(), 1);
    assert.equal($('#sign-hint').hidden, false);
    assert.equal($('button[type=submit]').disabled, true);
  } finally {
    close();
  }
});

test('Sign PDF keeps each copy independently positioned in both preview and export', async () => {
  const { $, drop, run, close, window } = await open('sign-pdf');
  try {
    await drop(three);
    const pad = $('#signature');
    const preview = $('#preview');
    const size = $('[name=size]');
    pad.getBoundingClientRect = () => new window.DOMRect(0, 0, 800, 300);
    preview.getBoundingClientRect = () => new window.DOMRect(0, 0, 500, 707);
    const drag = (target, x, y, endX, endY) => {
      for (const [type, clientX, clientY] of [['pointerdown', x, y], ['pointerup', endX, endY]]) {
        target.dispatchEvent(new window.PointerEvent(type, {
          bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, clientX, clientY,
        }));
      }
    };
    const turn = async selector => {
      $(selector).click();
      await until(() => !$('fieldset').disabled);
    };
    drag(pad, 40, 150, 760, 150);
    $('#sign-all').click();
    assert.equal(window.document.querySelectorAll('#sign-page-list [aria-pressed=true]').length, 3);
    drag($('#mark'), 250, 354, -100, -100);
    const first = $('#mark').style.cssText;
    assert.ok(parseFloat($('#mark').style.left) < 0 && parseFloat($('#mark').style.top) < 0);
    await turn('#sign-next');
    assert.equal($('#mark').style.left, '36%');
    size.value = '20';
    size.dispatchEvent(new window.Event('input', { bubbles: true }));
    drag($('#mark'), 250, 354, 700, 900);
    const second = $('#mark').style.cssText;
    assert.ok(parseFloat($('#mark').style.left) > 80 && parseFloat($('#mark').style.top) > 95);
    await turn('#sign-prev');
    assert.equal(size.value, '28');
    assert.equal($('#mark').style.cssText, first);
    await turn('#sign-next');
    assert.equal(size.value, '20');
    assert.equal($('#mark').style.cssText, second);
    await turn('#sign-next');
    assert.equal(size.value, '28');
    assert.equal($('#mark').style.left, '36%');

    await run();
    assert.ok(!$('#save').hidden, $('#message').textContent);
    const pdf = await (await fetch($('#save').getAttribute('href'))).blob();
    await renderPages(pdf, null, 1414, async (canvas, page) => {
      const ctx = canvas.getContext('2d');
      // At a corner each axis shows sqrt(1/2) of the signature.
      const centers = [[58, 22], [959, 1398], [500, 707]];
      for (const [index, [x, y]] of centers.entries()) {
        assert.equal(ctx.getImageData(x, y, 1, 1).data[0] < 200, index + 1 === page);
      }
    });

    $('#sign-all').click();
    assert.equal($('#sign-page-list [aria-pressed=true]').value, '3');
    await turn('#sign-page-list button[value="3"]');
    assert.ok(!$('#sign-page-error').hidden && $('#mark').hidden);
    await turn('#sign-page-list button[value="1"]');
    assert.equal($('[name=page]').value, '1');
    assert.equal(size.value, '28');
    assert.equal($('#mark').style.left, '36%');
    assert.ok($('#sign-page-error').hidden && !$('#mark').hidden);
  } finally {
    close();
  }
});

test('Sign PDF switches from numbered buttons to a page range field at four pages', async () => {
  const { $, window, drop, close } = await open('sign-pdf');
  try {
    const doc = await PDFDocument.create();
    for (let n = 1; n <= 4; n++) {
      doc.addPage();
      await drop(new File([await doc.save()], 'pages.pdf'));
      assert.equal($('#sign-page-list').hidden, n > 3);
      assert.equal($('#sign-page-list').childElementCount, n > 3 ? 0 : n);
      assert.equal($('#sign-range-field').hidden, n <= 3);
      assert.equal($('#sign-page-range').disabled, n <= 3);
    }
    const range = $('#sign-page-range');
    assert.equal(range.value, '1');
    $('#sign-all').click();
    assert.equal(range.value, '1-4');
    range.focus();
    range.value = '2, 4';
    range.dispatchEvent(new window.Event('input', { bubbles: true }));
    assert.equal($('#sign-all').checked, false);
    range.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    await until(() => !$('fieldset').disabled);
    assert.equal($('[name=page]').value, '2');
    await drop(three);
    assert.equal($('#sign-page-list').childElementCount, 3);
    assert.ok($('#sign-range-field').hidden);
  } finally {
    close();
  }
});

test('Sign PDF validates mixed ranges, preserves edits per signature and exports only chosen pages', async () => {
  const { $, drop, run, close, window } = await open('sign-pdf');
  try {
    const doc = await PDFDocument.create();
    for (let n = 0; n < 18; n++) doc.addPage();
    await drop(new File([await doc.save()], 'eighteen.pdf'));
    const range = $('#sign-page-range');
    const pad = $('#signature');
    const size = $('[name=size]');
    const edit = (value, field = range) => {
      field.focus();
      field.value = value;
      field.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    const draw = () => {
      pad.getBoundingClientRect = () => new window.DOMRect(0, 0, 800, 300);
      for (const [type, x] of [['pointerdown', 40], ['pointerup', 760]]) {
        pad.dispatchEvent(new window.PointerEvent(type, {
          bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, clientX: x, clientY: 150,
        }));
      }
    };
    draw();
    edit('1,2,3');
    assert.equal($('#sign-summary').textContent, '1 signature on 3 pages');
    edit('1-5');
    assert.equal($('#sign-summary').textContent, '1 signature on 5 pages');
    range.blur();
    $('#sign-next').click();
    await until(() => !$('fieldset').disabled);
    size.value = '42';
    size.dispatchEvent(new window.Event('input', { bubbles: true }));
    $('#sign-prev').click();
    await until(() => !$('fieldset').disabled);
    assert.equal(size.value, '28');
    for (const invalid of ['', '0', '19', '2-1', '1,,2', '1-19', '1,abc', '1-']) {
      edit(invalid);
      assert.equal(window.document.activeElement, range);
      assert.ok(!$('#sign-page-error').hidden);
      assert.ok($('button[type=submit]').disabled);
      assert.equal(range.getAttribute('aria-invalid'), 'true');
    }
    range.blur();
    edit('1-3, 2, 3-5');
    assert.equal($('#sign-page-error').textContent, '');
    assert.equal($('#sign-summary').textContent, '1 signature on 5 pages');
    const mixed = '1-3,6,8,9-18';
    edit(mixed);
    range.blur();
    assert.ok($('#sign-page-error').hidden);
    assert.equal($('#sign-summary').textContent, '1 signature on 15 pages');
    $('#sign-next').click();
    await until(() => !$('fieldset').disabled);
    assert.equal(size.value, '42', 'range edits retain independent sizing');
    $('#sign-add').click();
    draw();
    // Switch drawings directly on the preview while the page input has focus.
    const second = $('#sign-page-range-2');
    edit('2,4', second);
    const firstMark = $('.signature-mark:not(#mark)');
    for (const type of ['pointerdown', 'pointerup']) {
      firstMark.dispatchEvent(new window.PointerEvent(type, {
        bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true,
      }));
    }
    assert.equal(range.value, mixed);
    edit(mixed);
    assert.equal(size.value, '42', 'the other drawing cannot replace this placement');
    range.blur();
    $('.signature-mark:not(#mark)').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter' }));
    assert.equal(size.value, '28');
    edit('4,7', second);
    second.blur();
    await until(() => !$('fieldset').disabled);
    assert.equal($('[name=page]').value, '4');
    assert.equal(range.value, mixed);
    assert.equal(second.value, '4,7');
    await run();
    assert.ok(!$('#save').hidden, $('#message').textContent);
    const result = await PDFDocument.load(await (await fetch($('#save').getAttribute('href'))).arrayBuffer());
    assert.equal(result.getPageCount(), 18);
    result.getPages().forEach((page, i) => assert.equal(!!page.node.Contents(), i + 1 !== 5));
    edit('2-99');
    assert.ok($('#save').hidden);
    await run();
    assert.ok($('#save').hidden);
  } finally {
    close();
  }
});

test('Edit PDF keeps click placement for text', async () => {
  const { $, drop, close, window } = await open('edit-pdf');
  try {
    await drop(one);
    $('#preview').getBoundingClientRect = () => new window.DOMRect(100, 50, 500, 707);
    $('#page').dispatchEvent(new window.MouseEvent('click', { bubbles: true, clientX: 100, clientY: 50 }));
    assert.equal($('[name=x]').value, '0');
    assert.equal($('[name=y]').value, '0');
  } finally {
    close();
  }
});

for (const slug of ['edit-pdf', 'sign-pdf'])
  test('Built ' + slug + ' resets page bounds on replacement', async () => {
    const { $, drop, close, window } = await open(slug);
    try {
      await drop(three);
      const field = $('[name=page]');
      assert.equal(field.max, '3', $('#message').textContent);
      assert.equal($('#preview').hidden, false, $('#message').textContent);
      field.value = '99';
      field.dispatchEvent(new window.Event('input', { bubbles: true }));
      assert.equal(field.validity.rangeOverflow, true);
      assert.match($('#message').textContent, /page numbers/);
      await drop(one);
      assert.equal(field.max, '1');
      assert.equal(field.value, '1');
      assert.equal($('#preview').hidden, false);
    } finally {
      close();
    }
  });

test('100-page organizer bounds thumbnails, supports moving across batches and restores the full sequence', async () => {
  const dom = new JSDOM(readFileSync('dist/en/organize-pdf/index.html', 'utf8'));
  globalThis.document = dom.window.document;
  const $ = (s) => document.querySelector(s);
  let calls = 0;
  const renderer = {
    count: 100,
    render: async () => {
      calls++;
      return { canvas: document.createElement('canvas') };
    },
  };
  const list = organize(renderer, false, () => {}, assert.fail);
  try {
    await tick();
    assert.equal(calls, 12);
    assert.equal($('#page-order').childElementCount, 12);
    $('#page-order li:last-child button:nth-of-type(2)').click();
    await tick();
    assert.equal($('#page-order li').dataset.page, '12');
    assert.equal(list.sequence().split(',')[11], '13');
    $('#page-order li button:last-child').click();
    assert.equal(list.sequence().split(',').length, 99);
    $('#restore').click();
    await tick();
    assert.deepEqual(
      list.sequence().split(',').map(Number),
      Array.from({ length: 100 }, (_, i) => i + 1),
    );
    assert.ok($('#restore').disabled);
    assert.equal(document.querySelectorAll('#page-order canvas').length, 12);
    // Dragging page 1 onto Next batch moves it to index 12 (start of batch 2)
    const first = $('#page-order li');
    first.dispatchEvent(new dom.window.Event('dragstart', { bubbles: true, cancelable: true }));
    $('#next-batch').dispatchEvent(new dom.window.Event('dragover', { bubbles: true, cancelable: true }));
    $('#next-batch').dispatchEvent(new dom.window.Event('drop', { bubbles: true, cancelable: true }));
    await tick();
    assert.equal($('#page-order li').dataset.page, '1');
    assert.equal(list.sequence().split(',')[12], '1');
    assert.equal(list.sequence().split(',')[0], '2');
  } finally {
    list.close();
    dom.window.close();
    delete globalThis.document;
  }
});

test('Built single-PDF tools use left preview pane and right tools/download pane with live feedback', async () => {
  // Rotate PDF: live rotation preview + Download inside .split-controls-pane
  {
    const { $, drop, run, close, window } = await open('rotate-pdf');
    try {
      await drop(three);
      assert.ok($('.editor').classList.contains('has-workspace'));
      assert.equal($('#tool-filename').textContent, 'three.pdf');
      assert.equal($('#tool-page-count').textContent, '3 pages');
      assert.equal(window.document.querySelectorAll('#tool-page-list .tool-page-card').length, 3);
      await until(
        () => window.document.querySelectorAll('#tool-page-list .tool-page-card img').length === 3,
      );
      assert.equal($('#tool-page-list .tool-page-card img').style.transform, 'rotate(90deg)');
      $('[name=rotation]').value = '180';
      $('[name=rotation]').dispatchEvent(new window.Event('change', { bubbles: true }));
      assert.equal($('#tool-page-list .tool-page-card img').style.transform, 'rotate(180deg)');
      const rotateCards = [...window.document.querySelectorAll('#tool-page-list .tool-page-card')];
      assert.ok(rotateCards.every((c) => c.classList.contains('is-clickable') && c.getAttribute('role') === 'button'));
      rotateCards[1].click();
      assert.equal($('[name=pages]').value, '2');
      assert.deepEqual(rotateCards.map((c) => c.classList.contains('is-selected')), [false, true, false]);
      assert.deepEqual(rotateCards.map((c) => c.classList.contains('is-outside')), [true, false, true]);
      assert.equal(rotateCards[0].querySelector('img').style.transform, 'rotate(0deg)');
      assert.equal(rotateCards[1].querySelector('img').style.transform, 'rotate(180deg)');
      rotateCards[1].click();
      assert.equal($('[name=pages]').value, '');
      assert.deepEqual(rotateCards.map((c) => c.classList.contains('is-selected')), [false, false, false]);
      assert.equal(rotateCards[0].querySelector('img').style.transform, 'rotate(180deg)');
      await run();
      assert.equal($('#save').hidden, false, $('#message').textContent);
      assert.ok($('.split-controls-pane').contains($('#save')));
      assert.ok($('.split-controls-pane').contains($('#message')));
      $('#tool-clear').click();
      assert.equal($('.editor').classList.contains('has-workspace'), false);
    } finally {
      close();
    }
  }

  // Delete pages & Extract pages: live highlight/deletion marks and click-to-select
  {
    const { $, drop, close, window } = await open('delete-pages');
    try {
      await drop(three);
      $('[name=pages]').value = '2';
      $('[name=pages]').dispatchEvent(new window.Event('input', { bubbles: true }));
      const cards = [...window.document.querySelectorAll('#tool-page-list .tool-page-card')];
      assert.deepEqual(cards.map((c) => c.classList.contains('is-delete')), [false, true, false]);
      cards[2].click();
      assert.equal($('[name=pages]').value, '2-3');
      assert.deepEqual(cards.map((c) => c.classList.contains('is-delete')), [false, true, true]);
      cards[1].click();
      assert.equal($('[name=pages]').value, '3');
      assert.deepEqual(cards.map((c) => c.classList.contains('is-delete')), [false, false, true]);
    } finally {
      close();
    }
  }
  {
    const { $, drop, run, close, window } = await open('extract-pages');
    try {
      const distinct = await PDFDocument.create();
      distinct.addPage([100, 500]);
      distinct.addPage([200, 500]);
      distinct.addPage([300, 500]);
      await drop(new File([await distinct.save()], 'distinct.pdf'));
      assert.equal($('.tool-preview-hint').textContent, 'Click pages to select');
      $('[name=pages]').value = '1, 3';
      $('[name=pages]').dispatchEvent(new window.Event('input', { bubbles: true }));
      const cards = [...window.document.querySelectorAll('#tool-page-list .tool-page-card')];
      assert.deepEqual(cards.map((c) => c.classList.contains('is-selected')), [true, false, true]);
      assert.deepEqual(cards.map((c) => c.classList.contains('is-outside')), [false, true, false]);
      assert.deepEqual(cards.map((c) => c.getAttribute('aria-pressed')), ['true', 'false', 'true']);
      cards[2].click();
      cards[0].click();
      assert.equal($('[name=pages]').value, '');
      cards[2].click();
      cards[0].click();
      assert.equal($('[name=pages]').value, '3, 1');
      cards[1].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      assert.equal($('[name=pages]').value, '3, 1-2');
      assert.deepEqual(cards.map((c) => c.getAttribute('aria-pressed')), ['true', 'true', 'true']);
      cards[1].dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
      assert.equal($('[name=pages]').value, '3, 1');
      await run();
      assert.equal($('#save').hidden, false, $('#message').textContent);
      const outDoc = await PDFDocument.load(
        await (await fetch($('#save').getAttribute('href'))).arrayBuffer(),
      );
      assert.deepEqual(
        outDoc.getPages().map((p) => p.getWidth()),
        [300, 100],
      );
      cards[1].click();
      assert.equal($('[name=pages]').value, '3, 1-2');
      assert.equal($('#save').hidden, true);
    } finally {
      close();
    }
  }

  // Page numbers: renders badge on each preview card
  {
    const { $, drop, run, close, window } = await open('page-numbers');
    try {
      await drop(three);
      assert.equal($('.tool-preview-hint'), null);
      assert.equal($('#tool-page-list .tool-page-card').classList.contains('is-clickable'), false);
      assert.equal(window.document.querySelectorAll('#tool-page-list .tool-page-badge').length, 3);
      await run();
      assert.ok($('.split-controls-pane').contains($('#save')));
      assert.equal($('#save').hidden, false);
    } finally {
      close();
    }
  }
});

test('Built JPG to PDF uses left image deck with + button and right controls/download pane', async () => {
  const { $, drop, run, close, window } = await open('jpg-to-pdf');
  try {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=',
      'base64',
    );
    const img1 = new File([png], 'first.png', { type: 'image/png' });
    const img2 = new File([png], 'second.png', { type: 'image/png' });
    await drop(img1);
    assert.ok($('.editor').classList.contains('has-file'));
    assert.ok($('.editor').classList.contains('has-workspace'));
    assert.equal($('#merge-count').textContent, '1');
    assert.equal($('#merge-submit').disabled, false);
    await drop(img2);
    assert.equal($('#merge-count').textContent, '2');
    assert.equal(window.document.querySelectorAll('#merge-grid .merge-card').length, 2);
    await run();
    assert.equal($('#save').hidden, false, $('#message').textContent);
    assert.ok($('.merge-controls-pane').contains($('#save')));
    const outDoc = await PDFDocument.load(
      await (await fetch($('#save').getAttribute('href'))).arrayBuffer(),
    );
    assert.equal(outDoc.getPageCount(), 2);
  } finally {
    close();
  }
});

test('Compress PDF has three levels, real savings, and a usable original when nothing shrinks', async () => {
  const { $, drop, run, close, window } = await open('compress-pdf');
  try {
    await drop(one);
    await run();
    assert.equal($('#message').classList.contains('error'), false, $('#message').textContent);
    assert.equal($('#save').hidden, false);
    assert.equal($('#save').textContent, 'Download original');
    assert.equal($('#save').download, one.name);
    assert.deepEqual(await (await fetch($('#save').getAttribute('href'))).arrayBuffer(), await one.arrayBuffer());
    assert.equal($('.savings-ring strong').textContent, '0%');
    const levels = [...window.document.querySelectorAll('input[name=mode]')];
    assert.deepEqual(levels.map(el => el.value), ['extreme', 'recommended', 'less']);
    assert.equal($('input[name=mode]:checked').value, 'recommended');
    levels[2].click();
    assert.equal($('#save').hidden, true);
    assert.equal($('.savings-ring'), null);
    const padded = new File([one, ' '.repeat(3000)], 'large.pdf');
    await drop(padded);
    await run();
    assert.equal($('#save').hidden, false, $('#message').textContent);
    const data = await (await fetch($('#save').getAttribute('href'))).arrayBuffer();
    assert.ok(data.byteLength < padded.size);
    assert.equal($('.savings-ring strong').textContent, Math.round(100 * (1 - data.byteLength / padded.size)) + '%');
    assert.equal($('#save').textContent, 'Download');
    assert.equal($('#save').download, 'PDFWerk-compress.pdf');
    assert.equal((await PDFDocument.load(data)).getPageCount(), 1);
    $('#tool-clear').click();
    assert.equal($('.savings-ring'), null);
  } finally { close(); }
});

test('Protect PDF accepts matching passwords, hides stale downloads and clears secrets on removal', async () => {
  const { $, drop, run, close, window } = await open('protect-pdf');
  try {
    await drop(three);
    await until(() => $('#tool-page-list img'));
    assert.equal(window.document.querySelectorAll('#tool-page-list img').length, 1);
    assert.equal($('#tool-filename').textContent, 'three.pdf');
    const password = $('#pdf-password'), repeat = $('#repeat-password'), submit = $('button[type=submit]');
    const change = (input, value) => {
      input.value = value;
      input.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    assert.equal(password.type, 'password');
    assert.equal(repeat.type, 'password');
    assert.equal(submit.disabled, true);
    change(password, 'secret');
    change(repeat, 'secret2');
    assert.ok(submit.disabled);
    assert.match($('#password-note').textContent, /match/);
    await run();
    assert.ok($('#save').hidden);
    change(repeat, 'secret');
    assert.ok(!submit.disabled);
    $('button[aria-controls=pdf-password]').click();
    assert.equal(password.type, 'text');
    assert.equal(repeat.type, 'password');
    await run();
    assert.ok(!$('#save').hidden, $('#message').textContent);
    assert.equal($('#save').download, 'PDFWerk-protect.pdf');
    const bytes = await (await fetch($('#save').getAttribute('href'))).arrayBuffer();
    await assert.rejects(PDFDocument.load(bytes), /encrypted/i);
    change(password, 'ä'.repeat(64));
    assert.ok(submit.disabled && $('#save').hidden && !$('#save').hasAttribute('href'));
    assert.match($('#password-note').textContent, /127/);
    $('#tool-clear').click();
    assert.equal(password.value, '');
    assert.equal(repeat.value, '');
    assert.equal(password.type, 'password');
    await drop(one);
    assert.ok(submit.disabled && $('#save').hidden);
  } finally {
    close();
  }
});

test('Protect PDF updates the strength checklist from the first field without enforcing new rules', async () => {
  const { $, drop, run, close, window } = await open('protect-pdf');
  try {
    await drop(one);
    const meter = $('#password-strength');
    const tip = $('#password-checklist');
    const type = (value, field = '#pdf-password') => {
      $(field).value = value;
      $(field).dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    const checked = () => [...tip.querySelectorAll('[data-met="true"]')].map(item => item.dataset.rule);
    assert.equal(meter.dataset.level, 'empty');
    assert.ok(tip.hidden);
    type('a');
    assert.equal(meter.dataset.level, 'weak');
    assert.deepEqual(checked(), []);
    type('Ab1');
    assert.equal(meter.dataset.level, 'medium');
    assert.deepEqual(checked(), ['mixed', 'digit']);
    type('Äbcdef1!');
    assert.equal(meter.dataset.level, 'strong');
    assert.deepEqual(checked(), ['mixed', 'digit', 'special', 'length']);
    type('wrong', '#repeat-password');
    assert.equal(meter.dataset.level, 'strong');
    assert.ok($('button[type=submit]').disabled);
    const track = meter.querySelector('.strength-track');
    track.dispatchEvent(new window.PointerEvent('pointerenter', { pointerType: 'mouse' }));
    assert.ok(!tip.hidden);
    track.dispatchEvent(new window.PointerEvent('pointerleave', { pointerType: 'mouse', relatedTarget: tip }));
    assert.ok(tip.hidden);
    meter.click();
    assert.ok(!tip.hidden);
    meter.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(tip.hidden);
    type('abc12345');
    assert.equal(meter.dataset.level, 'medium');
    assert.deepEqual(checked(), ['digit', 'length']);
    type('abc');
    type('abc', '#repeat-password');
    assert.equal(meter.dataset.level, 'weak');
    assert.ok(!$('button[type=submit]').disabled);
    await run();
    assert.equal(meter.dataset.level, 'empty');
    assert.deepEqual(checked(), []);
    assert.ok(tip.hidden && !$('#save').hidden);
  } finally { close(); }
});

test('Sign PDF toggles a chosen signature on page 13 and limits the document to three drawings', async () => {
  const { $, drop, run, close, window } = await open('sign-pdf');
  try {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 15; i++) doc.addPage();
    await drop(new File([await doc.save()], '15-pages.pdf'));
    const page = $('[name=page]');
    const pad = $('#signature');
    const go = async n => {
      page.focus();
      page.value = String(n);
      page.dispatchEvent(new window.Event('input', { bubbles: true }));
      const enter = new window.KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      page.dispatchEvent(enter);
      assert.ok(enter.defaultPrevented);
      await until(() => !$('fieldset').disabled);
      assert.equal($('#preview').hidden, false);
    };
    const marks = () => window.document.querySelectorAll('.signature-mark:not([hidden])').length;
    const fields = () => Array.from(window.document.querySelectorAll('#sign-list input[type=text]'), i => i.value);
    const pick = n => $('.sign-entry:nth-child(' + n + ') .sign-pick').click();
    pad.getBoundingClientRect = () => new window.DOMRect(0, 0, 800, 300);
    const draw = y => {
      for (const [type, x] of [['pointerdown', 50], ['pointerup', 740]]) {
        pad.dispatchEvent(new window.PointerEvent(type, {
          bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, clientX: x, clientY: y,
        }));
      }
    };
    draw(145);
    const first = $('#sign-page-range');
    first.value = '1-3,6';
    first.dispatchEvent(new window.Event('input', {bubbles:true}));
    await go(13);
    assert.equal(marks(), 0);
    assert.deepEqual(fields(), ['1-3,6']);
    pick(1);
    assert.deepEqual(fields(), ['1-3,6,13']);
    assert.equal(marks(), 1);
    pick(1);
    assert.equal(page.value, '13');
    assert.equal(marks(), 0);
    assert.deepEqual(fields(), ['1-3,6']);
    pick(1);
    assert.equal(page.value, '13');
    assert.deepEqual(fields(), ['1-3,6,13']);
    assert.equal(marks(), 1);
    $('#sign-add').click();
    draw(105);
    assert.deepEqual(fields(), ['1-3,6,13', '13']);
    await go(9);
    const second = $('#sign-page-range-2');
    second.focus();
    second.value = '13,';
    second.dispatchEvent(new window.Event('input', { bubbles: true }));
    pick(2);
    assert.deepEqual(fields(), ['1-3,6,13', '13,9']);
    pick(1);
    assert.equal(marks(), 2);
    assert.deepEqual(fields(), ['1-3,6,13,9', '13,9']);
    assert.notEqual($('#mark').style.top, $('.signature-mark:not(#mark)').style.top);
    await go(2);
    pick(1);
    assert.equal(page.value, '2');
    assert.equal(marks(), 0);
    assert.deepEqual(fields(), ['1,3,6,13,9', '13,9']);
    pick(1);
    assert.deepEqual(fields(), ['1,3,6,13,9,2', '13,9']);
    first.value = '1-3,6,13,9';
    first.dispatchEvent(new window.Event('input', { bubbles: true }));
    await go(14);
    draw(190);
    assert.ok($('#sign-add').disabled);
    await go(15);
    draw(205);
    $('#sign-add').click();
    assert.deepEqual(fields(), ['1-3,6,13,9', '13,9', '14']);
    assert.equal(marks(), 0);
    pick(3);
    assert.equal(page.value, '15');
    assert.deepEqual(fields(), ['1-3,6,13,9', '13,9', '14,15']);
    await run();
    const pdf = await PDFDocument.load(await (await fetch($('#save').href)).arrayBuffer());
    pdf.getPages().forEach((p, i) => {
      const expected = [9,13].includes(i + 1) ? 2 : [1,2,3,6,14,15].includes(i + 1) ? 1 : 0;
      assert.equal(p.node.Resources().lookup(PDFName.of('XObject'))?.keys().length ?? 0, expected);
    });
    $('#sign-remove').click();
    assert.deepEqual(fields(), ['1-3,6,13,9', '13,9']);
    assert.equal($('#sign-add').disabled, false);
    draw(100);
    assert.deepEqual(fields(), ['1-3,6,13,9', '13,9', '15']);
    await drop(three);
    assert.equal($('#sign-list').childElementCount, 1);
    assert.ok($('#sign-limit').hidden);
  } finally {
    close();
  }
});

test('Sign PDF resizes from all four corners and restores the resized copy on this page only', async () => {
  const { $, window, drop, close, run } = await open('sign-pdf');
  try {
    await drop(three);
    const preview = $('#preview');
    const pad = $('#signature');
    const mark = $('#mark');
    const pick = $('.sign-pick');
    preview.getBoundingClientRect = () => new window.DOMRect(0, 0, 500, 707);
    pad.getBoundingClientRect = () => new window.DOMRect(0, 0, 800, 300);
    const drag = (target, dx, dy) => {
      for (const [type, x, y] of [['pointerdown', 40, 150], ['pointerup', 40 + dx, 150 + dy]]) {
        (type === 'pointerdown' ? target : window).dispatchEvent(new window.PointerEvent(type, {
          bubbles: true, pointerType: 'mouse', pointerId: 5, isPrimary: true, clientX: x, clientY: y,
        }));
      }
    };
    const box = () => {
      const left = parseFloat(mark.style.left) * 5;
      const top = parseFloat(mark.style.top) * 7.07;
      const width = parseFloat(mark.style.width) * 5;
      return { left, top, right: left + width, bottom: top + width * 300 / 800 };
    };
    const near = (a, b) => assert.ok(Math.abs(a - b) < 0.1, a + ' expected near ' + b);
    drag(pad, 720, 0);
    $('#sign-all').click();
    await run();
    assert.ok(!$('#save').hidden);
    const original = box();
    assert.equal(preview.querySelectorAll('.sign-handle').length, 4);
    for (const corner of ['nw', 'ne', 'sw', 'se']) {
      const handle = $('.sign-handle[data-corner="' + corner + '"]');
      const west = corner.endsWith('w');
      const north = corner.startsWith('n');
      const dx = west ? -80 : 80;
      const dy = north ? -30 : 30;
      drag(handle, dx, dy);
      assert.ok($('#save').hidden);
      assert.equal($('#sign-size-value').textContent, '44%');
      const resized = box();
      near(resized.left, original.left + (west ? dx : 0));
      near(resized.right, original.right + (west ? 0 : dx));
      near(resized.top, original.top + (north ? dy : 0));
      near(resized.bottom, original.bottom + (north ? 0 : dy));
      drag(handle, -dx, -dy);
      assert.equal($('[name=size]').value, '28');
    }
    const se = $('.sign-handle[data-corner="se"]');
    drag(se, 2000, 1000);
    near(box().right, 500);
    near(box().top, original.top);
    drag(se, -2000, -1000);
    assert.equal($('[name=size]').value, '5');
    drag(se, 195, 73.125);
    assert.equal($('[name=size]').value, '44');
    const resized = box();
    pick.click();
    assert.equal(pick.getAttribute('aria-pressed'), 'false');
    assert.equal($('#sign-all').checked, false);
    assert.equal($('#sign-page-list button[value="1"]').getAttribute('aria-pressed'), 'false');
    assert.equal($('[name=page]').value, '1');
    assert.ok(mark.hidden && $('.signature-handles').hidden);
    pick.click();
    assert.equal(pick.getAttribute('aria-pressed'), 'true');
    assert.equal($('#sign-all').checked, true);
    assert.deepEqual(box(), resized);
    $('#sign-next').click();
    await until(() => !$('fieldset').disabled);
    assert.equal($('[name=size]').value, '28');
    assert.deepEqual(box(), original);
    await run();
    const pdf = await (await fetch($('#save').href)).blob();
    await renderPages(pdf, null, 1414, async (canvas, page) => {
      const ink = (x, y) => canvas.getContext('2d').getImageData(x, y, 1, 1).data[0] < 200;
      assert.equal(ink(730, 737), page === 1, 'extended stroke on the resized page only');
      assert.equal(ink(500, 707), page !== 1, 'other pages keep their original size and position');
    });
  } finally {
    close();
  }
});

test('Sign PDF keeps unused drawings available and omits them from export', async () => {
  const { $, window, drop, close, run } = await open('sign-pdf');
  try {
    await drop(one);
    const pad = $('#signature');
    pad.getBoundingClientRect = () => new window.DOMRect(0, 0, 800, 300);
    const draw = y => {
      for (const [type, x] of [['pointerdown', 40], ['pointerup', 760]]) {
        pad.dispatchEvent(new window.PointerEvent(type, {
          bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, clientX: x, clientY: y,
        }));
      }
    };
    draw(150);
    const pick = $('.sign-pick');
    pick.click();
    assert.equal($('#sign-summary').textContent, 'No pages signed');
    assert.ok($('#sign-page-error').hidden);
    assert.ok($('[name=size]').disabled && !$('.sign-size').hidden);
    assert.equal(pick.disabled, false);
    assert.equal(pick.getAttribute('aria-pressed'), 'false');
    assert.equal($('button[type=submit]').disabled, true);
    assert.equal($('.signature-mark:not([hidden])'), null);
    pick.click();
    assert.equal($('#sign-list').childElementCount, 1);
    assert.equal($('#sign-summary').textContent, '1 signature on 1 page');
    $('#sign-add').click();
    draw(75);
    assert.equal($('#sign-summary').textContent, '2 signatures on 1 page');
    pick.click();
    assert.equal($('#sign-title').textContent, 'Signature 2');
    assert.equal($('#sign-summary').textContent, '1 signature on 1 page');
    assert.equal($('button[type=submit]').disabled, false);
    assert.equal($('#sign-list').childElementCount, 2);
    await run();
    const pdf = await PDFDocument.load(await (await fetch($('#save').href)).arrayBuffer());
    assert.equal(pdf.getPage(0).node.Resources().lookup(PDFName.of('XObject')).keys().length, 1);
    pick.click();
    assert.ok($('#save').hidden);
    assert.equal($('#sign-summary').textContent, '2 signatures on 1 page');
    await drop(three);
    assert.equal(window.document.querySelectorAll('.sign-handle').length, 4);
  } finally {
    close();
  }
});
