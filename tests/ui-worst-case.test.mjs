import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { tools } from '../src/lib/tools.ts';

const site = 'https://pdfwerk.de';
const read = (route) => readFileSync('dist' + route + 'index.html', 'utf8');
function href(lang, tool) {
  return (lang === 'de' ? '/' : '/en/') + (tool ? tool[lang][0] + '/' : '');
}
const singleFileTools = tools.filter((t) => !['merge', 'fromjpg'].includes(t.id));

for (const lang of ['de', 'en'])
  for (const tool of singleFileTools) {
    test(`UI: picker has no multiple attribute on ${tool.id} (${lang})`, () => {
      const dom = new JSDOM(read(href(lang, tool)), { url: site + href(lang, tool) });
      const picker = dom.window.document.querySelector('#picker');
      assert.ok(picker, `picker exists on ${href(lang, tool)}`);
      assert.equal(picker.multiple, false, `picker.multiple must be false on ${tool.id} (${lang})`);
      assert.equal(picker.getAttribute('multiple'), null, `multiple attribute must be absent on ${tool.id} (${lang})`);
      dom.window.close();
    });
  }

for (const lang of ['de', 'en'])
  for (const tool of tools.filter((t) => ['sign', 'text'].includes(t.id))) {
    test(`UI: page input has no max attribute on ${tool.id} (${lang}) — ISSUE-3`, () => {
      const dom = new JSDOM(read(href(lang, tool)), { url: site + href(lang, tool) });
      const pageInput = dom.window.document.querySelector('input[name="page"]');
      assert.ok(pageInput, `page input exists on ${href(lang, tool)}`);
      assert.equal(pageInput.hasAttribute('max'), false, `page input must NOT have max attribute on ${tool.id} (${lang})`);
      assert.equal(pageInput.min, '1', `page input min must be 1 on ${tool.id} (${lang})`);
      dom.window.close();
    });
  }

/* ---------- UI form validation worst cases ---------- */

test('UI: merge tool requires at least 2 files (multiple=true)', () => {
  const dom = new JSDOM(read(href('en', tools.find((t) => t.id === 'merge'))), { url: site + href('en', tools.find((t) => t.id === 'merge')) });
  const picker = dom.window.document.querySelector('#picker');
  assert.equal(picker.multiple, true, 'merge picker.multiple must be true');
  assert.notEqual(picker.getAttribute('multiple'), null, 'merge must have multiple attribute');
  dom.window.close();
});

test('UI: fromjpg tool accepts images (multiple=true)', () => {
  const dom = new JSDOM(read(href('en', tools.find((t) => t.id === 'fromjpg'))), { url: site + href('en', tools.find((t) => t.id === 'fromjpg')) });
  const picker = dom.window.document.querySelector('#picker');
  assert.equal(picker.multiple, true, 'fromjpg picker.multiple must be true');
  dom.window.close();
});

test('UI: single-file tools accept their document format', () => {
  for (const lang of ['de', 'en'])
    for (const tool of singleFileTools) {
      const dom = new JSDOM(read(href(lang, tool)), { url: site + href(lang, tool) });
      const picker = dom.window.document.querySelector('#picker');
      const expected = {fromword:'.docx',frompowerpoint:'.pptx',fromexcel:'.xlsx',fromhtml:'.html'}[tool.id] || 'application/pdf';
      assert.ok(picker.getAttribute('accept')?.includes(expected), `accept includes application/pdf on ${tool.id} (${lang})`);
      dom.window.close();
    }
});

test('UI: fromjpg accept includes image types', () => {
  const dom = new JSDOM(read(href('en', tools.find((t) => t.id === 'fromjpg'))), { url: site + href('en', tools.find((t) => t.id === 'fromjpg')) });
  const picker = dom.window.document.querySelector('#picker');
  assert.ok(picker.getAttribute('accept')?.includes('image/jpeg'), 'fromjpg accept includes image/jpeg');
  assert.ok(picker.getAttribute('accept')?.includes('image/png'), 'fromjpg accept includes image/png');
  dom.window.close();
});

/* ---------- OCR self-hosted (no CDN dependency) ---------- */

test('UI: ocr loads tesseract from local /ocr/ path, not jsDelivr CDN', () => {
  const src = readFileSync('src/lib/ocr.ts', 'utf8');
  assert.ok(src.includes("new URL('/ocr/'"), 'ocr.ts loads tesseract from local /ocr/ path');
  assert.ok(!src.includes('cdn.jsdelivr.net'), 'ocr.ts no longer depends on jsDelivr CDN');
  assert.ok(src.includes('tesseract.min.js'), 'ocr.ts references tesseract.min.js');
  assert.ok(src.includes('worker.min.js'), 'ocr.ts references worker.min.js');
});

/* ---------- settings hidden by default ---------- */

test('UI: #settings hidden until file loaded', () => {
  for (const lang of ['de', 'en'])
    for (const tool of singleFileTools) {
      const dom = new JSDOM(read(href(lang, tool)), { url: site + href(lang, tool) });
      const settings = dom.window.document.querySelector('#settings, #print-document');
      assert.ok(settings.hidden, `#settings hidden by default on ${tool.id} (${lang})`);
      dom.window.close();
    }
});
