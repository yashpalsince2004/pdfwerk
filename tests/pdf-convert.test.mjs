import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, degrees } from 'pdf-lib';
import { unzipSync, strFromU8 } from 'fflate';
import { createCanvas } from '@napi-rs/canvas';
import { JSDOM } from 'jsdom';
import { processFiles } from '../src/lib/operations.ts';
import { extractText, textLines } from '../src/lib/raster.ts';

// Canvas is only needed by the PDF/A rasterizer; the office writers use PDF.js text extraction.
globalThis.document = { createElement: () => createCanvas(1, 1) };

async function sample(...pages) {
  const doc = await PDFDocument.create();
  for (const lines of pages) {
    const page = doc.addPage([300, 400]);
    lines.forEach((line, index) => page.drawText(line, { x: 30, y: 350 - index * 24, size: 14 }));
  }
  return new File([await doc.save({ useObjectStreams: false })], 'sample.pdf');
}
const archive = (data) => unzipSync(data);
const xml = (parts, name) => strFromU8(parts[name]);
const parser = new JSDOM().window.DOMParser;

function assertWellFormed(parts) {
  for (const [name, data] of Object.entries(parts)) {
    if (!/\.(xml|rels)$/i.test(name)) continue;
    const doc = new parser().parseFromString(strFromU8(data), 'application/xml');
    assert.equal(doc.getElementsByTagName('parsererror').length, 0, `${name} is well-formed`);
  }
}
const textOf = (parts, name) => {
  const source = xml(parts, name);
  return [...source.matchAll(/<a:t[^>]*>([^<]*)<\/a:t>|<t[^>]*>([^<]*)<\/t>/g)]
    .map((match) => match[1] ?? match[2])
    .join('\n');
};

test('PDF to Word writes an editable DOCX with selectable PDF text', async () => {
  const result = await processFiles('toword', [await sample(['Hello PDFWerk', 'Grüße aus Köln'])]);
  assert.equal(result.ext, 'docx');
  const parts = archive(result.data);
  assert.ok(parts['word/document.xml']);
  assert.ok(parts['[Content_Types].xml']);
  assert.ok(parts['_rels/.rels']);
  const body = xml(parts, 'word/document.xml');
  assert.match(body, /Hello PDFWerk/);
  assert.match(body, /Grüße aus Köln/);
  assert.equal(Buffer.from(result.data).subarray(0, 2).toString(), 'PK');
});

test('PDF to PowerPoint creates a slide per page with text boxes', async () => {
  const result = await processFiles('topowerpoint', [
    await sample(['First slide'], ['Second slide']),
  ]);
  assert.equal(result.ext, 'pptx');
  const parts = archive(result.data);
  assert.ok(parts['ppt/presentation.xml']);
  assert.ok(parts['ppt/slides/slide1.xml']);
  assert.ok(parts['ppt/slides/slide2.xml']);
  assert.ok(parts['ppt/slideMasters/slideMaster1.xml']);
  assert.ok(parts['ppt/slideLayouts/slideLayout1.xml']);
  assert.ok(parts['ppt/theme/theme1.xml']);
  const body = xml(parts, 'ppt/presentation.xml');
  assert.match(body, /sldId id="256"/);
  assert.match(body, /sldId id="257"/);
  assert.equal(parts['ppt/slides/_rels/slide1.xml.rels'] !== undefined, true);
  assert.match(textOf(parts, 'ppt/slides/slide1.xml'), /First slide/);
  assert.match(textOf(parts, 'ppt/slides/slide2.xml'), /Second slide/);
});

test('PDF to Excel writes page text into an XLSX worksheet', async () => {
  const result = await processFiles('toexcel', [
    await sample(['Invoice 42', 'Total 19,99 EUR'], ['Second page']),
  ]);
  assert.equal(result.ext, 'xlsx');
  const parts = archive(result.data);
  assert.ok(parts['xl/workbook.xml']);
  assert.ok(parts['xl/worksheets/sheet1.xml']);
  assert.match(xml(parts, 'xl/workbook.xml'), /sheet name="PDFWerk"/);
  const sheet = xml(parts, 'xl/worksheets/sheet1.xml');
  assert.match(sheet, /Invoice 42/);
  assert.match(sheet, /Second page/);
  assert.match(sheet, /Page 1/);
  assert.match(sheet, /Page 2/);
});

test('PDF to PDF/A embeds pages, XMP metadata and an sRGB output intent', async () => {
  const result = await processFiles('topdfa', [await sample(['Archive me'], ['Second page'])]);
  assert.equal(result.ext, 'pdf');
  const doc = await PDFDocument.load(result.data);
  assert.equal(doc.getPageCount(), 2);
  assert.deepEqual(doc.getPages().map((page) => [page.getWidth(), page.getHeight()]), [
    [300, 400],
    [300, 400],
  ]);
  assert.ok(doc.catalog.get(PDFName.of('OutputIntents')));
  const metadata = doc.context.lookup(doc.catalog.get(PDFName.of('Metadata')));
  assert.ok(metadata);
  const xmp = new TextDecoder().decode(metadata.contents);
  assert.match(xmp, /pdfaid:part>2</);
  assert.match(xmp, /pdfaid:conformance>B</);
});

test('Office conversions reject scanned PDFs without selectable text', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 300]);
  const scanned = new File([await doc.save()], 'scan.pdf');
  await assert.rejects(processFiles('toword', [scanned]), /noTextToOffice/);
  await assert.rejects(processFiles('topowerpoint', [scanned]), /noTextToOffice/);
  await assert.rejects(processFiles('toexcel', [scanned]), /noTextToOffice/);
});

test('Office outputs are well-formed OPC packages', async () => {
  for (const id of ['toword', 'topowerpoint', 'toexcel']) {
    const { data } = await processFiles(id, [await sample(['Package check'])]);
    const parts = archive(data);
    assertWellFormed(parts);
    const types = new parser().parseFromString(xml(parts, '[Content_Types].xml'), 'application/xml');
    for (const override of types.getElementsByTagName('Override')) {
      const name = override.getAttribute('PartName').slice(1);
      assert.ok(parts[name], `${id}: content type part ${name} exists`);
    }
    const root = new parser().parseFromString(xml(parts, '_rels/.rels'), 'application/xml');
    for (const rel of root.getElementsByTagName('Relationship')) {
      const target = rel.getAttribute('Target');
      assert.ok(parts[target], `${id}: root relationship target ${target} exists`);
    }
  }
});

test('PDF conversions reject empty, non-PDF, corrupt and encrypted input', async () => {
  await assert.rejects(processFiles('toword', [new File([], 'empty.pdf')]), /zeroBytes/);
  await assert.rejects(
    processFiles('topowerpoint', [new File(['%PDF-1.4\nbroken'], 'broken.pdf')]),
  );
  await assert.rejects(processFiles('toexcel', [new File(['not a pdf'], 'note.txt')]), /type/);
  const locked = await PDFDocument.create();
  locked.addPage();
  locked.context.trailerInfo.Encrypt = locked.context.register(
    locked.context.obj({ Filter: 'Standard' }),
  );
  const encrypted = new File([await locked.save({ useObjectStreams: false })], 'locked.pdf');
  await assert.rejects(processFiles('toword', [encrypted]), /encrypted/);
});

test('text extraction maps rotated pages into viewport coordinates', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 400]);
  page.drawText('Hello', { x: 30, y: 350, size: 14 });
  page.drawText('World', { x: 30, y: 320, size: 14 });
  page.setRotation(degrees(90));
  const file = new File([await doc.save({ useObjectStreams: false })], 'rotated.pdf');
  const pages = await extractText(file);
  assert.equal(pages[0].width, 400);
  assert.equal(pages[0].height, 300);
  assert.deepEqual(
    pages[0].lines.map((line) => line.text),
    ['Hello', 'World'],
  );
  assert.ok(pages[0].lines.every((line) => line.x > 300));
});

test('textLines rebuilds reading order from positioned PDF.js runs', () => {
  const lines = textLines(
    [
      { str: 'world', transform: [10, 0, 0, 10, 120, 300], width: 40, height: 10 },
      { str: 'Hello', transform: [10, 0, 0, 10, 30, 300], width: 38, height: 10 },
      { str: 'Next', transform: [10, 0, 0, 10, 30, 280], width: 32, height: 10 },
    ],
    [1, 0, 0, -1, 0, 400],
  );
  assert.deepEqual(
    lines.map((line) => line.text),
    ['Hello world', 'Next'],
  );
});
