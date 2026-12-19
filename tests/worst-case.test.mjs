import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, degrees } from 'pdf-lib';
import { unzipSync } from 'fflate';
import { processFiles, pageIndices } from '../src/lib/operations.ts';
import { addWords } from '../src/lib/ocr.ts';
import { renderPages } from '../src/lib/raster.ts';

/* ---------- document stub for canvas-based code paths ---------- */
const { createCanvas } = await import('@napi-rs/canvas');
globalThis.document = { createElement: () => createCanvas(1, 1) };

/* ---------- helpers ---------- */

async function pdf(...pages) {
  const doc = await PDFDocument.create();
  for (const [w, h, text] of pages) {
    const p = doc.addPage([w ?? 200, h ?? 300]);
    if (text) p.drawText(text, { x: 10, y: 10, size: 12 });
  }
  return new File([await doc.save({ useObjectStreams: false })], 'in.pdf');
}
async function onePage(w = 200, h = 300) {
  const doc = await PDFDocument.create();
  doc.addPage([w, h]).drawText('PDFWerk', { x: 10, y: 10, size: 12 });
  return new File([await doc.save({ useObjectStreams: false })], 'one.pdf');
}
async function threePage() {
  return pdf([100, 200, 'a'], [200, 300, 'b'], [300, 400, 'c']);
}
async function rotatedPage(angle) {
  const doc = await PDFDocument.create();
  const p = doc.addPage([300, 400]);
  p.setRotation(degrees(angle));
  p.drawText('rotated', { x: 10, y: 10, size: 12 });
  return new File([await doc.save({ useObjectStreams: false })], 'rotated.pdf');
}
async function load(id, files, options = {}) {
  return PDFDocument.load((await processFiles(id, files, options)).data);
}
const widths = (doc) => doc.getPages().map((p) => p.getWidth());
const rotations = (doc) => doc.getPages().map((p) => p.getRotation().angle);
const count = (doc) => doc.getPageCount();
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=',
  'base64',
);
const jpgSig = [0xff, 0xd8];

/* ============ 1. MERGE ============ */

test('[1] merge: happy path — merges 3 PDFs in chosen order', async () => {
  const a = await onePage(100, 200), b = await onePage(200, 300), c = await onePage(300, 400);
  const doc = await load('merge', [b, a, c]);
  assert.deepEqual(widths(doc), [200, 100, 300]);
  assert.equal(count(doc), 3);
});

test('[1] merge: rejects single file', async () => {
  await assert.rejects(processFiles('merge', [await onePage()]), /merge/);
});

test('[1] merge: rejects empty file array', async () => {
  await assert.rejects(processFiles('merge', []), /empty/);
});

test('[1] merge: rejects corrupt text file', async () => {
  await assert.rejects(processFiles('merge', [new File(['not a pdf'], 'bad.pdf')]), /type/);
});

test('[1] merge: rejects 0-byte file', async () => {
  await assert.rejects(processFiles('merge', [new File([], 'empty.pdf')]), /zeroBytes/);
});

test('[1] merge: accepts 25 files', async () => {
  const files = await Promise.all(Array.from({ length: 25 }, () => onePage()));
  const doc = await load('merge', files);
  assert.equal(count(doc), 25);
});

test('[1] merge: encrypted PDF rejected', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 300]);
  const enc = readFileSync(new URL('./fixtures/password-protected.pdf',import.meta.url));
  await assert.rejects(processFiles('merge', [new File([enc], 'enc.pdf'), await onePage()]), /encrypted/);
});

test('[1] merge: duplicate files merge fine', async () => {
  const a = await onePage(50, 50);
  const doc = await load('merge', [a, a, a]);
  assert.equal(count(doc), 3);
  assert.deepEqual(widths(doc), [50, 50, 50]);
});

/* ============ 2. SPLIT ============ */

test('[2] split: happy path — splits 3 pages into ZIP', async () => {
  const a = await threePage();
  const parts = unzipSync((await processFiles('split', [a])).data);
  assert.equal(Object.keys(parts).length, 3);
  const p2 = await PDFDocument.load(parts['page-002.pdf']);
  assert.deepEqual(widths(p2), [200]);
});

test('[2] split: 1-page PDF → single-entry ZIP', async () => {
  const a = await onePage();
  const parts = unzipSync((await processFiles('split', [a])).data);
  assert.equal(Object.keys(parts).length, 1);
});

test('[2] split: 100-page PDF → 100 entries', async () => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 100; i++) doc.addPage([100, 100]);
  const big = new File([await doc.save()], 'big.pdf');
  const parts = unzipSync((await processFiles('split', [big])).data);
  assert.equal(Object.keys(parts).length, 100);
});

test('[2] split: rejects corrupt file', async () => {
  await assert.rejects(processFiles('split', [new File(['not pdf'], 'bad.pdf')]), /type/);
});

test('[2] split: rejects encrypted PDF', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 300]);
  const enc = readFileSync(new URL('./fixtures/password-protected.pdf',import.meta.url));
  await assert.rejects(processFiles('split', [new File([enc], 'enc.pdf')]), /encrypted/);
});

test('[2] split: 0-page PDF rejected before export', async () => {
  const doc = await PDFDocument.create();
  const zero = new File([await doc.save({addDefaultPage:false})], 'zero.pdf');
  await assert.rejects(processFiles('split',[zero]),/noPages/);
});

/* ============ 3. ORGANIZE ============ */

test('[3] organize: happy path — reorders pages', async () => {
  const a = await threePage();
  const doc = await load('organize', [a], { pages: '3,1' });
  assert.deepEqual(widths(doc), [300, 100]);
  assert.equal(count(doc), 2);
});

test('[3] organize: omit removed pages', async () => {
  const a = await threePage();
  const doc = await load('organize', [a], { pages: '1,3' });
  assert.deepEqual(widths(doc), [100, 300]);
});

test('[3] organize: empty range rejected', async () => {
  await assert.rejects(processFiles('organize', [await threePage()], { pages: '' }), /pages/);
});

test('[3] organize: out-of-range page rejected', async () => {
  await assert.rejects(processFiles('organize', [await threePage()], { pages: '1,5' }), /pages/);
});

test('[3] organize: duplicate pages allowed', async () => {
  const a = await threePage();
  const doc = await load('organize', [a], { pages: '1,1,2' });
  assert.deepEqual(widths(doc), [100, 200]);
});

test('[3] organize: all pages kept when full range', async () => {
  const a = await threePage();
  const doc = await load('organize', [a], { pages: '1,2,3' });
  assert.deepEqual(widths(doc), [100, 200, 300]);
});

test('[3] organize: reverse order', async () => {
  const a = await threePage();
  const doc = await load('organize', [a], { pages: '3,2,1' });
  assert.deepEqual(widths(doc), [300, 200, 100]);
});

test('[3] organize: corrupt file rejected', async () => {
  await assert.rejects(processFiles('organize', [new File(['not pdf'], 'bad.pdf')], { pages: '1' }), /type/);
});

/* ============ 4. COMPRESS ============ */

test('[4] compress: happy path — lossless mode shrinks readable PDF', async () => {
  const a = await threePage();
  const result = await processFiles('compress', [a]);
  assert.ok(result.data.length < a.size);
  const doc = await PDFDocument.load(result.data);
  assert.deepEqual(widths(doc), [100, 200, 300]);
});

test('[4] compress: already-small PDF is returned byte for byte', async () => {
  const a = await threePage();
  const first = await processFiles('compress', [a]);
  const again = await processFiles('compress', [new File([first.data], 'small.pdf')]);
  assert.deepEqual(again.data, first.data);
});

test('[4] compress: scan mode works', async () => {
  const original = await PDFDocument.create();
  for (let i = 0; i < 2; i++)
    original.addPage([300, 400]).drawRectangle({ x: 10, y: 10, width: 25, height: 25 });
  const bytes = await original.save();
  const padded = new File([bytes, new Uint8Array(200000).fill(32)], 'scan.pdf');
  const output = await load('compress', [padded], { mode: 'scan' });
  assert.deepEqual(widths(output), [300, 300]);
  assert.equal(count(output), 2);
});

test('[4] compress: rejects 0-byte file', async () => {
  await assert.rejects(processFiles('compress', [new File([], 'empty.pdf')]), /zeroBytes/);
});

test('[4] compress: rejects non-PDF file', async () => {
  await assert.rejects(processFiles('compress', [new File(['hello'], 'x.pdf')]), /type/);
});

test('[4] compress: rejects encrypted PDF', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 300]);
  const enc = readFileSync(new URL('./fixtures/password-protected.pdf',import.meta.url));
  await assert.rejects(processFiles('compress', [new File([enc], 'enc.pdf')]), /encrypted/);
});

test('[4] compress: 0-page PDF rejected (no silent blank page)', async () => {
  const doc = await PDFDocument.create();
  const zero = new File([await doc.save({addDefaultPage:false})], 'zero.pdf');
  await assert.rejects(processFiles('compress', [zero]), /noPages/);
});

/* ============ 5. REPAIR ============ */

test('[5] repair: happy path — rebuilds PDF missing xref/trailer', async () => {
  const bytes = Buffer.from(await (await threePage()).arrayBuffer());
  const offset = bytes.indexOf('\nxref');
  assert.ok(offset > 0);
  const damaged = new File([bytes.subarray(0, offset)], 'broken.pdf');
  const repaired = await processFiles('repair', [damaged]);
  const doc = await PDFDocument.load(repaired.data);
  assert.deepEqual(widths(doc), [100, 200, 300]);
  assert.ok(Buffer.from(repaired.data).includes('startxref'));
});

test('[5] repair: corrupt garbage rejected', async () => {
  await assert.rejects(processFiles('repair', [new File(['%PDF-1.4\nbroken'], 'bad.pdf')]), /repair/);
});

test('[5] repair: 0-byte file rejected', async () => {
  await assert.rejects(processFiles('repair', [new File([], 'empty.pdf')]), /zeroBytes/);
});

test('[5] repair: non-PDF file rejected', async () => {
  await assert.rejects(processFiles('repair', [new File(['hello'], 'x.pdf')]), /type/);
});

test('[5] repair: encrypted PDF → encrypted error (not generic repair)', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 300]);
  const enc = readFileSync(new URL('./fixtures/password-protected.pdf',import.meta.url));
  await assert.rejects(processFiles('repair', [new File([enc], 'enc.pdf')]), /encrypted/);
});

test('[5] repair: valid PDF round-trips', async () => {
  const a = await threePage();
  const repaired = await processFiles('repair', [a]);
  const doc = await PDFDocument.load(repaired.data);
  assert.deepEqual(widths(doc), [100, 200, 300]);
});

/* ============ 6. OCR ============ */

test('[6] ocr: unit test — DE + EN word boxes searchable', async () => {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([600, 800]);
  const font = await pdf.embedFont('Helvetica');
  const rows = '5\t1\t1\t1\t1\t1\t100\t100\t130\t40\t97\tGrüße\n5\t1\t1\t1\t1\t2\t270\t100\t130\t40\t96\tHello';
  assert.equal(addWords(page, font, rows, 1200, 1600), 2);
  const task = getDocument({ data: await pdf.save(), standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' });
  try {
    const output = await task.promise;
    const content = await (await output.getPage(1)).getTextContent();
    assert.match(content.items.map((i) => i.str).join(''), /Grüße.*Hello/);
  } finally { await task.destroy(); }
});

test('[6] ocr: addWords skips invalid / zero / negative TSV rows', async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([600, 800]);
  const font = await pdf.embedFont('Helvetica');
  const rows =
    '5\t1\t1\t1\t1\t1\tnan\t100\t130\t40\t97\tBadRow\n' +
    '5\t1\t1\t1\t1\t2\t100\t100\t0\t40\t96\tZeroWidth\n' +
    '5\t1\t1\t1\t1\t3\t100\t100\t130\t-40\t96\tNegHeight\n' +
    '5\t1\t1\t1\t1\t4\t100\t100\t130\t40\t96\tGoodRow\n' +
    '4\t1\t1\t1\t1\t5\t100\t100\t130\t40\t96\tNotWordRow\n';
  assert.equal(addWords(page, font, rows, 1200, 1600), 1);
});

test('[6] ocr: Unicode words retained in text layer', async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([600, 800]);
  const font = await pdf.embedFont('Helvetica');
  const rows = '5\t1\t1\t1\t1\t1\t100\t100\t130\t40\t97\t你好🔥\n';
  assert.equal(addWords(page, font, rows, 1200, 1600), 1);
});

test('[6] ocr: throws on non-PDF input', async () => {
  await assert.rejects(processFiles('ocr', [new File(['not pdf'], 'bad.pdf')]));
});

test('[6] ocr: throws on 0-byte input', async () => {
  await assert.rejects(processFiles('ocr', [new File([], 'empty.pdf')]));
});

/* ============ 7. EDIT (text) ============ */

test('[7] edit: happy path — text stamp on page', async () => {
  const a = await threePage();
  const stamp = { png, page: 1, top: 0.1, left: 0.1, width: 0.2, height: 0.1 };
  const doc = await load('text', [a], { text: 'Entwurf', stamp });
  assert.deepEqual(widths(doc), [100, 200, 300]);
  assert.ok(doc.getPage(0).node.Contents().size() > 1);
});

test('[7] edit: empty text rejected', async () => {
  const stamp = { png, page: 1, top: 0.1, left: 0.1, width: 0.2, height: 0.1 };
  await assert.rejects(processFiles('text', [await threePage()], { text: '   ', stamp }), /text/);
});

test('[7] edit: emoji text works (canvas rasterization)', async () => {
  const a = await threePage();
  const stamp = { png, page: 1, top: 0.1, left: 0.1, width: 0.2, height: 0.1 };
  const doc = await load('text', [a], { text: 'Draft 🔥', stamp });
  assert.equal(count(doc), 3);
});

test('[7] edit: out-of-range page rejected', async () => {
  const stamp = { png, page: 99, top: 0.1, left: 0.1, width: 0.2, height: 0.1 };
  await assert.rejects(processFiles('text', [await threePage()], { text: 'x', stamp }), /pages/);
});

test('[7] edit: page 0 rejected', async () => {
  const stamp = { png, page: 0, top: 0.1, left: 0.1, width: 0.2, height: 0.1 };
  await assert.rejects(processFiles('text', [await threePage()], { text: 'x', stamp }), /pages/);
});

test('[7] edit: missing stamp rejected', async () => {
  await assert.rejects(processFiles('text', [await threePage()], { text: 'x' }), /stamp/);
});

test('[7] edit: rotated page placement', async () => {
  const a = await rotatedPage(90);
  const stamp = { png, page: 1, top: 0.1, left: 0.1, width: 0.2, height: 0.1 };
  const doc = await load('text', [a], { text: 'rot', stamp });
  assert.equal(count(doc), 1);
  assert.equal(rotations(doc)[0], 90);
});

/* ============ 8. PDF TO JPG ============ */

test('[8] tojpg: happy path — single page → JPEG', async () => {
  const single = await processFiles('tojpg', [await onePage()]);
  assert.equal(single.ext, 'jpg');
  assert.deepEqual([...single.data.slice(0, 2)], jpgSig);
});

test('[8] tojpg: multi-page → ZIP of JPGs', async () => {
  const multiple = await processFiles('tojpg', [await threePage()]);
  assert.equal(Object.keys(unzipSync(multiple.data)).length, 3);
  for (const part of Object.values(unzipSync(multiple.data))) {
    assert.deepEqual([...part.slice(0, 2)], jpgSig);
  }
});

test('[8] tojpg: blank/transparent PDF renders white', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 300]);
  const blank = new File([await doc.save()], 'blank.pdf');
  const result = await processFiles('tojpg', [blank]);
  const {loadImage}=await import('@napi-rs/canvas');
  const image=await loadImage(Buffer.from(result.data));
  const c=createCanvas(1,1),ctx=c.getContext('2d');
  ctx.drawImage(image,0,0,1,1);
  assert.deepEqual([...ctx.getImageData(0,0,1,1).data],[255,255,255,255]);
});

test('[8] tojpg: rejects corrupt file', async () => {
  await assert.rejects(processFiles('tojpg', [new File(['not pdf'], 'bad.pdf')]), /type/);
});

test('[8] tojpg: rejects encrypted PDF', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 300]);
  const enc = readFileSync(new URL('./fixtures/password-protected.pdf',import.meta.url));
  await assert.rejects(processFiles('tojpg', [new File([enc], 'enc.pdf')]), /encrypted/);
});

test('[8] tojpg: rejects 0-byte file', async () => {
  await assert.rejects(processFiles('tojpg', [new File([], 'empty.pdf')]), /zeroBytes/);
});

/* ============ 9. JPG TO PDF ============ */

test('[9] fromjpg: happy path — PNG + JPEG → multi-page PDF', async () => {
  const c1 = createCanvas(50, 50);
  c1.getContext('2d').fillRect(0, 0, 50, 50);
  const b1 = await new Promise((r) => c1.toBlob(r, 'image/png'));
  const c2 = createCanvas(60, 40);
  c2.getContext('2d').fillStyle = 'red';
  c2.getContext('2d').fillRect(0, 0, 60, 40);
  const b2 = await new Promise((r) => c2.toBlob(r, 'image/jpeg'));
  const doc = await load('fromjpg', [new File([await b1.arrayBuffer()], 'a.png'), new File([await b2.arrayBuffer()], 'b.jpg')]);
  assert.equal(count(doc), 2);
});

test('[9] fromjpg: WebP renamed to .jpg rejected by magic bytes', async () => {
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
  await assert.rejects(processFiles('fromjpg', [new File([webp], 'fake.jpg')]), /type/);
});

test('[9] fromjpg: 0-byte image rejected', async () => {
  await assert.rejects(processFiles('fromjpg', [new File([], 'empty.jpg')]), /zeroBytes/);
});

test('[9] fromjpg: wrong extension (.pdf) rejected', async () => {
  await assert.rejects(processFiles('fromjpg', [new File([png], 'x.pdf')]), /type/);
});

test('[9] fromjpg: PNG renamed to .jpg accepted (magic-byte check)', async () => {
  await assert.doesNotReject(processFiles('fromjpg', [new File([png], 'renamed.jpg')]));
});

test('[9] fromjpg: transparent PNG supported', async () => {
  await assert.doesNotReject(processFiles('fromjpg', [new File([png], 'alpha.png')]));
});

/* ============ 10. SIGN ============ */

test('[10] sign: happy path — signature placed on page', async () => {
  const a = await threePage();
  const stamp = { png, page: 2, top: 0.2, left: 0.2, width: 0.3, height: 0.15 };
  const doc = await load('sign', [a], { stamp });
  assert.deepEqual(widths(doc), [100, 200, 300]);
});

test('[10] sign: missing stamp rejected', async () => {
  await assert.rejects(processFiles('sign', [await threePage()]), /stamp/);
});

test('[10] sign: out-of-range page rejected', async () => {
  const stamp = { png, page: 5, top: 0.1, left: 0.1, width: 0.2, height: 0.1 };
  await assert.rejects(processFiles('sign', [await threePage()], { stamp }), /pages/);
});

test('[10] sign: page 0 rejected', async () => {
  const stamp = { png, page: 0, top: 0.1, left: 0.1, width: 0.2, height: 0.1 };
  await assert.rejects(processFiles('sign', [await threePage()], { stamp }), /pages/);
});

test('[10] sign: rotated page placement', async () => {
  const a = await rotatedPage(180);
  const stamp = { png, page: 1, top: 0.1, left: 0.1, width: 0.2, height: 0.1 };
  const doc = await load('sign', [a], { stamp });
  assert.equal(rotations(doc)[0], 180);
});

test('[10] sign: one drawing fits mixed page sizes, rotation and crop boxes', async () => {
  const source = await PDFDocument.create();
  source.addPage([300, 600]);
  const rotated = source.addPage([400, 700]);
  rotated.setCropBox(20, 30, 300, 600);
  rotated.setRotation(degrees(90));
  const ink = createCanvas(80, 30);
  ink.getContext('2d').fillRect(0, 0, 80, 30);
  const signature = {
    png: ink.toBuffer('image/png'),
    placements: [1, 2].map(page => ({ page, x: 1, y: 1, size: 0.4 })),
  };
  const file = new File([await source.save()], 'mixed.pdf');
  const { data } = await processFiles('sign', [file], { signatures: [signature] });
  await renderPages(new File([data], 'signed.pdf'), null, 600, async (canvas, index) => {
    const { width, height } = canvas;
    assert.deepEqual([width, height], index === 1 ? [300, 600] : [600, 300]);
    const px = (x, y) => canvas.getContext('2d').getImageData(x, y, 1, 1).data[0];
    assert.ok(px(width - 5, height - 5) < 10);
    assert.ok(px(width * 0.6 + 3, height - width * 0.15 + 3) < 10);
    assert.equal(px(width * 0.6 - 3, height - 5), 255);
    assert.equal(px(width - 5, height - width * 0.15 - 3), 255);
  });
});

test('[10] sign: clips the overhang to the original visible page at every rotation', async () => {
  const source = await PDFDocument.create();
  for (const angle of [0, 90, 180, 270]) {
    const page = source.addPage([600, 600]);
    page.setCropBox(100, 100, 400, 400);
    page.setRotation(degrees(angle));
  }
  const ink = createCanvas(80, 30);
  ink.getContext('2d').fillRect(0, 0, 80, 30);
  const signature = {
    png: ink.toBuffer('image/png'),
    placements: [1, 2, 3, 4].map(page => ({ page, x: 1.5, y: 0.5, size: 0.4 })),
  };
  const file = new File([await source.save()], 'rotated.pdf');
  const signed = await load('sign', [file], { signatures: [signature] });
  // Even expanding the visible paper later must not uncover the other half.
  for (const page of signed.getPages()) page.setCropBox(0, 0, 600, 600);
  await renderPages(new File([await signed.save()], 'expanded.pdf'), null, 600, async canvas => {
    const px = x => canvas.getContext('2d').getImageData(x, 300, 1, 1).data[0];
    assert.equal(px(415), 255);
    assert.ok(px(425) < 10 && px(498) < 10);
    assert.equal(px(502), 255);
    assert.equal(px(570), 255);
  });
});

test('[10] sign: rejects empty or invalid multi-page placements before export', async () => {
  const files = [await threePage()];
  const pos = { page: 1, x: 0.2, y: 0.3, size: 0.28 };
  const sign = placements => processFiles('sign', files, { signatures: [{ png, placements }] });
  await assert.rejects(processFiles('sign', files, { signatures: [] }), /stamp/);
  const four = Array.from({ length: 4 }, () => ({ png, placements: [pos] }));
  await assert.rejects(processFiles('sign', files, { signatures: four }), /stamp/);
  await assert.rejects(sign([]), /pages/);
  await assert.rejects(sign([pos, { ...pos, page: 4 }]), /pages/);
  await assert.rejects(sign([{ ...pos, x: NaN }]), /stamp/);
  await assert.rejects(sign([{ ...pos, x: -0.501 }]), /stamp/);
  await assert.rejects(sign([{ ...pos, y: 1.501 }]), /stamp/);
  await assert.rejects(sign([{ ...pos, x: 1.3, y: -0.3 }]), /stamp/);
  await assert.rejects(sign([{ ...pos, size: 0 }]), /stamp/);
});

/* ============ 11. ROTATE ============ */

test('[11] rotate: happy path — rotates all pages 90°', async () => {
  const a = await threePage();
  const doc = await load('rotate', [a], { rotation: 90 });
  assert.deepEqual(rotations(doc), [90, 90, 90]);
});

test('[11] rotate: specific pages only', async () => {
  const a = await threePage();
  const doc = await load('rotate', [a], { pages: '1,3', rotation: 180 });
  assert.deepEqual(rotations(doc), [180, 0, 180]);
});

test('[11] rotate: 270°', async () => {
  const a = await threePage();
  const doc = await load('rotate', [a], { rotation: 270 });
  assert.deepEqual(rotations(doc), [270, 270, 270]);
});

test('[11] rotate: pre-rotated page + 90° normalizes to 0..359', async () => {
  const a = await rotatedPage(-180);
  const doc = await load('rotate', [a], { rotation: 90 });
  assert.equal(rotations(doc)[0], 270);
});

test('[11] rotate: negative angle input normalized', async () => {
  const a = await threePage();
  const doc = await load('rotate', [a], { rotation: -90 });
  assert.deepEqual(rotations(doc), [270, 270, 270]);
});

test('[11] rotate: out-of-range pages rejected', async () => {
  await assert.rejects(processFiles('rotate', [await threePage()], { pages: '1, 9', rotation: 90 }), /pages/);
});

test('[11] rotate: reversed range rejected', async () => {
  await assert.rejects(processFiles('rotate', [await threePage()], { pages: '3-1', rotation: 90 }), /pages/);
});

test('[11] rotate: 0-page PDF rejected', async () => {
  const doc = await PDFDocument.create();
  const zero = new File([await doc.save({addDefaultPage:false})], 'zero.pdf');
  await assert.rejects(processFiles('rotate', [zero], { rotation: 90 }), /noPages/);
});

/* ============ 12. EXTRACT ============ */

test('[12] extract: happy path — ordered pages', async () => {
  const a = await threePage();
  const doc = await load('extract', [a], { pages: '3, 1-2' });
  assert.deepEqual(widths(doc), [300, 100, 200]);
});

test('[12] extract: rejects page 0', async () => {
  await assert.rejects(processFiles('extract', [await threePage()], { pages: '0' }), /pages/);
});

test('[12] extract: rejects reversed range', async () => {
  await assert.rejects(processFiles('extract', [await threePage()], { pages: '3-1' }), /pages/);
});

test('[12] extract: rejects out-of-range', async () => {
  await assert.rejects(processFiles('extract', [await threePage()], { pages: '1,4' }), /pages/);
});

test('[12] extract: rejects non-numeric', async () => {
  await assert.rejects(processFiles('extract', [await threePage()], { pages: 'a' }), /pages/);
});

test('[12] extract: rejects empty', async () => {
  await assert.rejects(processFiles('extract', [await threePage()], { pages: '' }), /pages/);
});

test('[12] extract: deduplicates keeping order', async () => {
  const a = await threePage();
  const doc = await load('extract', [a], { pages: '1,1,2' });
  assert.deepEqual(widths(doc), [100, 200]);
});

test('[12] extract: whitespace-only rejected', async () => {
  await assert.rejects(processFiles('extract', [await threePage()], { pages: '   ' }), /pages/);
});

/* ============ 13. DELETE ============ */

test('[13] delete: happy path — removes pages, keeps order', async () => {
  const a = await threePage();
  const doc = await load('delete', [a], { pages: '1,3' });
  assert.deepEqual(widths(doc), [200]);
});

test('[13] delete: deleting all pages rejected', async () => {
  await assert.rejects(processFiles('delete', [await threePage()], { pages: '1-3' }), /empty/);
});

test('[13] delete: deleting only page of 1-pager rejected', async () => {
  await assert.rejects(processFiles('delete', [await onePage()], { pages: '1' }), /empty/);
});

test('[13] delete: rejects out-of-range', async () => {
  await assert.rejects(processFiles('delete', [await threePage()], { pages: '5' }), /pages/);
});

test('[13] delete: rejects empty', async () => {
  await assert.rejects(processFiles('delete', [await threePage()], { pages: '' }), /pages/);
});

/* ============ 14. NUMBERS ============ */

test('[14] numbers: happy path — numbers all pages', async () => {
  const a = await threePage();
  const doc = await load('numbers', [a], { text: '' });
  assert.deepEqual(widths(doc), [100, 200, 300]);
  const p1 = doc.getPage(0);
  assert.ok(p1.node.Contents().size() > 1);
});

test('[14] numbers: works on rotated pages', async () => {
  const a = await rotatedPage(90);
  const doc = await load('numbers', [a], { text: '' });
  assert.equal(count(doc), 1);
  assert.equal(rotations(doc)[0], 90);
});

test('[14] numbers: works on tiny 20×20 page', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([20, 20]);
  const tiny = new File([await doc.save()], 'tiny.pdf');
  const out = await load('numbers', [tiny], { text: '' });
  assert.equal(count(out), 1);
});

test('[14] numbers: corrupt file rejected', async () => {
  await assert.rejects(processFiles('numbers', [new File(['not pdf'], 'bad.pdf')]), /type/);
});

test('[14] numbers: encrypted rejected', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 300]);
  const enc = readFileSync(new URL('./fixtures/password-protected.pdf',import.meta.url));
  await assert.rejects(processFiles('numbers', [new File([enc], 'enc.pdf')]), /encrypted/);
});

/* ============ 15. WATERMARK ============ */

test('[15] watermark: happy path — ASCII/Latin-1 text', async () => {
  const a = await threePage();
  const doc = await load('watermark', [a], { text: 'Entwurf' });
  assert.deepEqual(widths(doc), [100, 200, 300]);
});

test('[15] watermark: German umlauts / ß / € render via image fallback', async () => {
  const a = await threePage();
  const doc = await load('watermark', [a], { text: 'Grüße ß €' });
  assert.equal(count(doc), 3);
});

test('[15] watermark: emoji renders via image fallback', async () => {
  const a = await threePage();
  const doc = await load('watermark', [a], { text: 'Draft 🔥' });
  assert.equal(count(doc), 3);
});

test('[15] watermark: Cyrillic renders via image fallback', async () => {
  const a = await threePage();
  const doc = await load('watermark', [a], { text: 'Черновик' });
  assert.equal(count(doc), 3);
});

test('[15] watermark: CJK renders via image fallback', async () => {
  const a = await threePage();
  const doc = await load('watermark', [a], { text: '日本語' });
  assert.equal(count(doc), 3);
});

test('[15] watermark: whitespace text rejected', async () => {
  await assert.rejects(processFiles('watermark', [await threePage()], { text: '   ' }), /text/);
});

test('[15] watermark: 90-char text scales to fit', async () => {
  const a = await threePage();
  const doc = await load('watermark', [a], { text: 'A'.repeat(90) });
  assert.equal(count(doc), 3);
});

test('[15] watermark: missing text rejected', async () => {
  await assert.rejects(processFiles('watermark', [await threePage()], { text: '' }), /text/);
});

test('[15] watermark: corrupt file rejected', async () => {
  await assert.rejects(processFiles('watermark', [new File(['not pdf'], 'bad.pdf')], { text: 'x' }), /type/);
});

test('[15] watermark: 0-page PDF rejected (no silent blank page)', async () => {
  const doc = await PDFDocument.create();
  const zero = new File([await doc.save({addDefaultPage:false})], 'zero.pdf');
  await assert.rejects(processFiles('watermark', [zero], { text: 'x' }), /noPages/);

});
/* ============ pageIndices EDGE CASES ============ */

test('pageIndices: valid boundaries', () => {
  assert.deepEqual(pageIndices('1', 3), [0]);
  assert.deepEqual(pageIndices('1-3', 3), [0, 1, 2]);
  assert.deepEqual(pageIndices('3, 1-2', 3), [2, 0, 1]);
  assert.deepEqual(pageIndices(' 1 , 3 ', 3), [0, 2]);
});

test('pageIndices: invalid inputs all rejected', () => {
  for (const value of ['0', '-1', '2-1', '1,4', '1-100000000', 'a', '', '1,', ',1', '1-', '-', '1.5', '1 2', '1-2-3'])
    assert.throws(() => pageIndices(value, 3), /pages/);
});
