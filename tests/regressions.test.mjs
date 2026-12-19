import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, degrees, PDFName } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { processFiles } from '../src/lib/operations.ts';
import { addWords } from '../src/lib/ocr.ts';
import { validateUpload } from '../src/lib/files.ts';
import { renderPages } from '../src/lib/raster.ts';

const file = (data, name = 'test.pdf') => new File([data], name);
const doc = await PDFDocument.create();
const blank = file(await doc.save({ addDefaultPage: false }));
doc.addPage([200, 300]).setRotation(degrees(-180));
const single = file(await doc.save());
const protectedDoc = await PDFDocument.create();
protectedDoc.addPage();
protectedDoc.context.trailerInfo.Encrypt = protectedDoc.context.register(
  protectedDoc.context.obj({ Filter: 'Standard' }),
);
const locked = file(await protectedDoc.save({ useObjectStreams: false }));

test('Empty PDFs never generate an archive or a blank output page', async () => {
  for (const id of [
    'split',
    'organize',
    'repair',
    'ocr',
    'compress',
    'tojpg',
    'sign',
    'text',
    'rotate',
    'delete',
    'extract',
    'numbers',
    'watermark',
    'merge',
  ]) {
    await assert.rejects(
      processFiles(id, id === 'merge' ? [single, blank] : [blank]),
      /^Error: noPages$/,
      id,
    );
  }
  await assert.rejects(processFiles('compress', [blank], { mode: 'scan' }), /^Error: noPages$/);
});
test('Repair distinguishes encrypted and unreadable input', async () => {
  await assert.rejects(processFiles('repair', [locked]), /^Error: encrypted$/);
  await assert.rejects(processFiles('repair', [file('%PDF-1.4\nbroken')]), /^Error: repair$/);
});
test('Page bounds rejected before embedding stamps or rendering', async () => {
  for (const page of [0, -1, 1.5, 2, 99, NaN]) {
    for (const id of ['text', 'sign']) {
      await assert.rejects(processFiles(id, [single], { stamp: { page } }), /^Error: pages$/);
    }
    await assert.rejects(
      renderPages(single, page, 100, async () => {}),
      /^Error: pages$/,
    );
  }
  const { data } = await processFiles('rotate', [single], { rotation: 90 });
  assert.equal((await PDFDocument.load(data)).getPage(0).getRotation().angle, 270);
});
test('Rejects zero bytes, incorrect types and renamed WebP before queuing', async () => {
  for (const ext of ['jpg', 'png', 'pdf']) {
    await assert.rejects(validateUpload(file('', 'file.' + ext), ext !== 'pdf'), /zeroBytes/);
  }
  await assert.rejects(validateUpload(file('RIFF    WEBP', 'a.jpg'), true), /type/);
  await assert.rejects(validateUpload(file('not a pdf'), false), /type/);
  await validateUpload(file(createCanvas(5, 5).toBuffer('image/png'), 'a.jpg'), true);
  await validateUpload(single, false);
});
test('Watermarks use a reusable image for text outside WinAnsi', async () => {
  globalThis.document = { createElement: () => createCanvas(1, 1) };
  try {
    for (const text of ['Draft 🔥', 'Черновик', '日本語', 'العربية', '→ ★']) {
      const { data } = await processFiles('watermark', [single], { text });
      const page = (await PDFDocument.load(data)).getPage(0);
      assert.ok(page.node.Resources().lookup(PDFName.of('XObject')).keys().length > 0);
    }
  } finally {
    delete globalThis.document;
  }
});
test('All eight EXIF transforms preserve orientation, including mirrored images', async () => {
  const c = createCanvas(120, 80),
    ctx = c.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, 120, 80);
  ctx.fillStyle = 'black';
  ctx.fillRect(0, 0, 60, 40);
  const jpg = c.toBuffer('image/jpeg');
  const expected = [0, 1, 3, 2, 0, 1, 3, 2];
  globalThis.document = { createElement: () => createCanvas(1, 1) };
  try {
    for (let i = 1; i <= 8; i++) {
      const exif = Buffer.from(
        'ffe1002245786966000049492a0008000000010012010300010000000000000000000000',
        'hex',
      );
      exif[28] = i;
      const bytes = Buffer.concat([jpg.subarray(0, 2), exif, jpg.subarray(2)]);
      const { data } = await processFiles('fromjpg', [file(bytes, 'photo.jpg')]);
      const page = (await PDFDocument.load(data)).getPage(0);
      assert.equal(page.getWidth(), i < 5 ? 120 : 80);
      await renderPages(file(data), 1, 120, async (canvas) => {
        const pixels = canvas.getContext('2d');
        const corners = [0, 1, 2, 3].map(
          (j) =>
            pixels.getImageData(j % 2 ? canvas.width - 10 : 10, j > 1 ? canvas.height - 10 : 10, 1, 1)
              .data[0],
        );
        assert.equal(
          corners.findIndex((v) => v < 80),
          expected[i - 1],
          'orientation ' + i,
        );
      });
    }
  } finally {
    delete globalThis.document;
  }
});
test('Unicode OCR words round-trip through PDF.js without filtering or shifting', async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([300, 400]);
  page.setCropBox(10, 10, 280, 380);
  page.setRotation(degrees(90));
  const font = await pdf.embedFont('Helvetica');
  const word = 'Über→東京★🔥';
  const tsv = '5\t1\t1\t1\t1\t1\t25\t20\t140\t18\t94\t' + word;
  assert.equal(addWords(page, font, tsv, 380, 280), 1);
  const task = getDocument({ data: await pdf.save() });
  try {
    const output = await task.promise;
    const content = await (await output.getPage(1)).getTextContent();
    assert.equal(content.items.map((it) => it.str).join(''), word);
    assert.deepEqual(content.items[0].transform.slice(4), [48, 35]);
  } finally {
    await task.destroy();
  }
});
