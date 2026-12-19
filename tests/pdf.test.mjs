import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, decodePDFRawStream } from 'pdf-lib';
import { unzipSync } from 'fflate';
import { processFiles, pageIndices } from '../src/lib/operations.ts';
import { resolveNupLayout, nupSlotCoord } from '../src/lib/nup-layout.ts';

async function sample(...widths) {
  const doc = await PDFDocument.create();
  for (const width of widths) doc.addPage([width, 600]).drawText('PDFWerk');
  return new File([await doc.save({ useObjectStreams: false })], 'sample.pdf');
}
const a = await sample(100, 200, 300),
  b = await sample(400);
const load = async (...args) => PDFDocument.load((await processFiles(...args)).data);
const widths = (doc) => doc.getPages().map((p) => p.getWidth());

test('Merge and split preserve page order', async () => {
  const doc = await load('merge', [b, a]);
  assert.deepEqual(widths(doc), [400, 100, 200, 300]);
  const parts = unzipSync((await processFiles('split', [a])).data);
  assert.equal(Object.keys(parts).length, 3);
  assert.deepEqual(widths(await PDFDocument.load(parts['page-002.pdf'])), [200]);
  await assert.rejects(processFiles('merge', [a]), /merge/);
});
test('Split PDF supports custom ranges, page subsets, and merged PDF download', async () => {
  const zipRes = await processFiles('split', [a], {
    ranges: [
      { from: 1, to: 2 },
      { from: 2, to: 3 },
    ],
    mergeRanges: false,
  });
  assert.equal(zipRes.ext, 'zip');
  const rangeParts = unzipSync(zipRes.data);
  assert.deepEqual(Object.keys(rangeParts), ['range-001-p1-2.pdf', 'range-002-p2-3.pdf']);
  assert.deepEqual(widths(await PDFDocument.load(rangeParts['range-001-p1-2.pdf'])), [100, 200]);
  assert.deepEqual(widths(await PDFDocument.load(rangeParts['range-002-p2-3.pdf'])), [200, 300]);

  const mergedRes = await processFiles('split', [a], {
    ranges: [
      { from: 3, to: 3 },
      { from: 1, to: 2 },
    ],
    mergeRanges: true,
  });
  assert.equal(mergedRes.ext, 'pdf');
  assert.deepEqual(widths(await PDFDocument.load(mergedRes.data)), [300, 100, 200]);

  const pagesMerged = await processFiles('split', [a], { pages: '3, 1', mergeRanges: true });
  assert.equal(pagesMerged.ext, 'pdf');
  assert.deepEqual(widths(await PDFDocument.load(pagesMerged.data)), [300, 100]);

  await assert.rejects(processFiles('split', [a], { ranges: [] }), /pages/);
  await assert.rejects(processFiles('split', [a], { ranges: [{ from: 3, to: 1 }] }), /pages/);
  await assert.rejects(processFiles('split', [a], { ranges: [{ from: 1, to: 4 }] }), /pages/);
});
test('Pages per sheet combines pages, respects layout/paper/fill/borders and rejects invalid options', async () => {
  const two = await load('nup', [a], { perSheet: 2 });
  assert.equal(two.getPageCount(), 2);
  assert.deepEqual(
    two.getPages().map((p) => [p.getWidth(), p.getHeight()]),
    [
      [841.89, 595.28],
      [841.89, 595.28],
    ],
  );
  const four = await load('nup', [a], { perSheet: 4 });
  assert.equal(four.getPageCount(), 1);
  assert.deepEqual([four.getPage(0).getWidth(), four.getPage(0).getHeight()], [595.28, 841.89]);

  // Paper + orientation + fill order + custom grid + border
  const letterLandscape = await load('nup', [a], {
    nup: { cols: 3, rows: 1, paper: 'letter', orientation: 'landscape', border: true, margin: 24, gap: 16 },
  });
  assert.equal(letterLandscape.getPageCount(), 1);
  assert.deepEqual([letterLandscape.getPage(0).getWidth(), letterLandscape.getPage(0).getHeight()], [792, 612]);

  const legalPortraitDown = await load('nup', [a], {
    nup: { perSheet: 4, paper: 'legal', orientation: 'portrait', fillOrder: 'down', border: true },
  });
  assert.equal(legalPortraitDown.getPageCount(), 1);
  assert.deepEqual([legalPortraitDown.getPage(0).getWidth(), legalPortraitDown.getPage(0).getHeight()], [612, 1008]);

  const streamText = (doc) => {
    const contents = doc.getPage(0).node.Contents();
    const refs = typeof contents?.asArray === 'function' ? contents.asArray() : [contents];
    return refs
      .map((r) => {
        const obj = doc.context.lookup(r) ?? r;
        return obj?.contents ? Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1') : '';
      })
      .join('\n');
  };
  assert.match(streamText(legalPortraitDown), /0\.65 0\.65 0\.7 RG[\s\S]*\nh\nS\n/);
  assert.doesNotMatch(streamText(four), /\nh\nS\n/);

  // Down fill places 2nd slot at col=0, row=1; across fill places 2nd slot at col=1, row=0.
  assert.deepEqual(nupSlotCoord(1, 2, 2, 'across'), [1, 0]);
  assert.deepEqual(nupSlotCoord(1, 2, 2, 'down'), [0, 1]);
  assert.equal(resolveNupLayout({ perSheet: 6, orientation: 'portrait' }).cols, 2);
  assert.equal(resolveNupLayout({ perSheet: 6, orientation: 'landscape' }).cols, 3);

  await assert.rejects(processFiles('nup', [a], { perSheet: 3 }), /pages/);
  await assert.rejects(processFiles('nup', [a], { nup: { cols: 9, rows: 1 } }), /pages/);
  await assert.rejects(processFiles('nup', [a], { nup: { perSheet: 4, margin: 400 } }), /nupMargin/);
});
test('Crop & resize trims each page separately and scales the document to a target size', async () => {
  const source = await PDFDocument.create();
  source.addPage([200, 400]).drawText('First');
  source.addPage([400, 200]).drawText('Second');
  const file = new File([await source.save()], 'crop.pdf');

  const cropped = await load('crop', [file], {
    crops: [
      { x: 0.1, y: 0.2, width: 0.5, height: 0.6 },
      { x: 0, y: 0, width: 1, height: 1 },
    ],
  });
  const [first, second] = cropped.getPages();
  for (const [actual, expected] of [
    [first.getWidth(), 100],
    [first.getHeight(), 240],
    [first.getCropBox().x, 20],
    [first.getCropBox().y, 80],
    [second.getWidth(), 400],
    [second.getHeight(), 200],
  ]) {
    assert.ok(Math.abs(actual - expected) < 0.01, `${actual} != ${expected}`);
  }

  const resized = await load('crop', [file], { resize: { width: 300, height: 300 } });
  assert.deepEqual(
    resized.getPages().map((p) => [p.getWidth(), p.getHeight()]),
    [
      [300, 300],
      [300, 300],
    ],
  );

  await assert.rejects(
    processFiles('crop', [file], { crops: [{ x: 0.9, y: 0, width: 0.5, height: 1 }] }),
    /crop/,
  );
  await assert.rejects(processFiles('crop', [file], { resize: { width: 1, height: 1 } }), /resize/);
});

test('Page ranges are bounded and ordered', async () => {
  for (const value of ['0', '-1', '2-1', '1,4', '1-100000000', 'a', ''])
    assert.throws(() => pageIndices(value, 3), /pages/);
  assert.deepEqual(widths(await load('extract', [a], { pages: '3, 1-2' })), [300, 100, 200]);
  assert.deepEqual(widths(await load('delete', [a], { pages: '1,3' })), [200]);
  await assert.rejects(processFiles('delete', [a], { pages: '1-3' }), /empty/);
  const rotated = await load('rotate', [a], { pages: '1,3', rotation: 90 });
  assert.deepEqual(
    rotated.getPages().map((p) => p.getRotation().angle),
    [90, 0, 90],
  );
});
test('Lossless compression produces a smaller readable PDF or keeps the original', async () => {
  const result = await processFiles('compress', [a]);
  assert.ok(result.data.length < a.size);
  assert.deepEqual(widths(await PDFDocument.load(result.data)), [100, 200, 300]);
  const again = await processFiles('compress', [new File([result.data], 'small.pdf')]);
  assert.deepEqual(again.data, result.data);

  // Uncompressed streams copied into a merged PDF still shrink losslessly
  const rawDoc = await PDFDocument.create();
  const { PDFName } = await import('pdf-lib');
  const font = await rawDoc.embedFont('Helvetica');
  const pg = rawDoc.addPage([400, 800]);
  const ops = Array.from({ length: 30 }, (_, i) => `BT /F1 12 Tf 40 ${750 - i * 20} Td (Line ${i}) Tj ET`).join('\n');
  pg.node.set(PDFName.of('Contents'), rawDoc.context.register(rawDoc.context.stream(ops)));
  pg.node.Resources().set(PDFName.of('Font'), rawDoc.context.obj({ F1: font.ref }));
  const rawFile = new File([await rawDoc.save()], 'raw.pdf');
  const merged = await processFiles('merge', [rawFile, b]);
  const compressed = await processFiles('compress', [new File([merged.data], 'merged.pdf')], { mode: 'safe' });
  assert.ok(compressed.data.length < merged.data.length);
  assert.equal((await PDFDocument.load(compressed.data)).getPageCount(), 2);
});
test('Page numbers, watermark, image conversion and overlays', async () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=',
    'base64',
  );
  assert.equal((await load('fromjpg', [new File([png], 'image.png')])).getPageCount(), 1);
  const stamp = { png, page: 1, top: 0.1, left: 0.1, width: 0.2, height: 0.1 };
  for (const id of ['numbers', 'watermark', 'text', 'sign']) {
    const doc = await load(id, [a], { text: 'Entwurf', stamp });
    assert.deepEqual(widths(doc), [100, 200, 300]);
    assert.ok(doc.getPage(0).node.Contents().size() > 1);
  }
});

test('Raster export creates JPEG images and scan compression preserves page count', async () => {
  const { createCanvas } = await import('@napi-rs/canvas');
  globalThis.document = { createElement: () => createCanvas(1, 1) };
  try {
    const single = await processFiles('tojpg', [b]);
    assert.equal(single.ext, 'jpg');
    assert.deepEqual([...single.data.slice(0, 2)], [255, 216]);
    const multiple = await processFiles('tojpg', [a]);
    assert.equal(Object.keys(unzipSync(multiple.data)).length, 3);
    const original = await PDFDocument.create();
    for (let i = 0; i < 2; i++)
      original.addPage([300, 400]).drawRectangle({ x: 10, y: 10, width: 25, height: 25 });
    const bytes = await original.save();
    const padded = new File([bytes, new Uint8Array(200000).fill(32)], 'scan.pdf');
    const output = await load('compress', [padded], { mode: 'scan' });
    assert.deepEqual(widths(output), [300, 300]);
  } finally {
    delete globalThis.document;
  }
});

test('Organize PDF saves pages in the selected order and omits removed pages', async () => {
  assert.deepEqual(widths(await load('organize', [a], { pages: '3,1' })), [300, 100]);
  await assert.rejects(processFiles('organize', [a], { pages: '' }), /pages/);
});

test('Repair reconstructs a PDF with its cross-reference table and trailer removed', async () => {
  const bytes = Buffer.from(await a.arrayBuffer());
  const offset = bytes.indexOf('\nxref');
  assert.ok(offset > 0);
  const damaged = new File([bytes.subarray(0, offset)], 'broken.pdf');
  const repaired = await processFiles('repair', [damaged]);
  assert.deepEqual(widths(await PDFDocument.load(repaired.data)), [100, 200, 300]);
  assert.ok(Buffer.from(repaired.data).includes('startxref'));
  await assert.rejects(processFiles('repair', [new File(['%PDF-1.4\nbroken'], 'bad.pdf')]), /repair/);
});

test('Watermark options support formatting, image watermarks, mosaic, page ranges and under/over layers', async () => {
  const { createCanvas } = await import('@napi-rs/canvas');
  const { openPdf } = await import('../src/lib/raster.ts');
  const { PDFName, rgb } = await import('pdf-lib');
  globalThis.document = { createElement: () => createCanvas(1, 1) };
  try {
    // 1. Page range & formatting (bold/italic/underline/color/rotation/mosaic)
    const ranged = await load('watermark', [a], {
      watermark: {
        kind: 'text',
        text: 'Draft',
        font: 'times',
        size: 28,
        bold: true,
        italic: true,
        underline: true,
        color: '#e8131d',
        position: 0,
        mosaic: true,
        opacity: 0.5,
        rotation: 45,
        fromPage: 2,
        toPage: 3,
        layer: 'over',
      },
    });
    assert.equal(ranged.getPage(0).node.Contents().size(), 1);
    assert.ok(ranged.getPage(1).node.Contents().size() > 1);
    assert.ok(ranged.getPage(2).node.Contents().size() > 1);

    // 2. Layer 'under' paints below existing PDF content while 'over' paints above
    const rectDoc = await PDFDocument.create();
    rectDoc.addPage([300, 300]).drawRectangle({ x: 40, y: 40, width: 220, height: 220, color: rgb(0, 0, 0) });
    const rectFile = new File([await rectDoc.save()], 'rect.pdf');
    const c = createCanvas(80, 80);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 80, 80);
    const redPng = new Uint8Array(c.toBuffer('image/png'));

    const underRes = await processFiles('watermark', [rectFile], {
      watermark: { kind: 'image', image: redPng, position: 4, opacity: 1, layer: 'under' },
    });
    const overRes = await processFiles('watermark', [rectFile], {
      watermark: { kind: 'image', image: redPng, position: 4, opacity: 1, layer: 'over' },
    });

    const underPdf = await openPdf(new File([underRes.data], 'under.pdf'));
    const overPdf = await openPdf(new File([overRes.data], 'over.pdf'));
    try {
      const underPx = (await underPdf.render(1, 300)).canvas.getContext('2d').getImageData(150, 150, 1, 1).data;
      const overPx = (await overPdf.render(1, 300)).canvas.getContext('2d').getImageData(150, 150, 1, 1).data;
      assert.equal(underPx[0], 0);
      assert.ok(overPx[0] > 200);
    } finally {
      await underPdf.close();
      await overPdf.close();
    }

    // 3. Custom font options (Impact, Comic, Lohit Devanagari/Marathi, Verdana) render cleanly
    for (const font of ['impact', 'arial-unicode', 'verdana', 'comic', 'lohit-marathi', 'lohit-devanagari']) {
      const styled = await load('watermark', [b], {
        watermark: { kind: 'text', text: font.startsWith('lohit') ? 'नमस्ते' : 'Impact', font, size: 36 },
      });
      assert.ok(styled.getPage(0).node.Resources().lookup(PDFName.of('XObject')).keys().length > 0, font);
    }

    // 4. Invalid page range rejected
    await assert.rejects(
      processFiles('watermark', [a], { watermark: { kind: 'text', text: 'Hi', fromPage: 3, toPage: 1 } }),
      /pages/,
    );
    const imgPage = (await PDFDocument.load(overRes.data)).getPage(0);
    assert.ok(imgPage.node.Resources().lookup(PDFName.of('XObject')).keys().length > 0);
  } finally {
    delete globalThis.document;
  }
});

test('OCR word boxes become searchable German and English text', async () => {
  const { addWords } = await import('../src/lib/ocr.ts');
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([600, 800]);
  const font = await pdf.embedFont('Helvetica');
  const rows =
    '5\t1\t1\t1\t1\t1\t100\t100\t130\t40\t97\tGrüße\n5\t1\t1\t1\t1\t2\t270\t100\t130\t40\t96\tHello';
  assert.equal(addWords(page, font, rows, 1200, 1600), 2);
  const task = getDocument({
    data: await pdf.save(),
    standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/',
  });
  try {
    const output = await task.promise;
    const content = await (await output.getPage(1)).getTextContent();
    assert.match(content.items.map((item) => item.str).join(''), /Grüße.*Hello/);
  } finally {
    await task.destroy();
  }
});

test('Compression presets shrink embedded photos at different strengths while keeping text', async () => {
  const { createCanvas, loadImage } = await import('@napi-rs/canvas');
  const canvas = createCanvas(800, 600);
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const v = (i * 71 ^ (i >> 7)) & 255;
    pixels.data.set([v, v / 2, 255 - v, 255], i);
  }
  ctx.putImageData(pixels, 0, 0);
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 350]);
  page.drawImage(await doc.embedJpg(canvas.toBuffer('image/jpeg', 98)), {width:400, height:300});
  page.drawText('Selectable text', {x:10, y:320});
  const input = new File([await doc.save()], 'photo.pdf');
  globalThis.document = { createElement: () => createCanvas(1, 1) };
  globalThis.createImageBitmap = async blob => loadImage(Buffer.from(await blob.arrayBuffer()));
  try {
    let size = input.size;
    for (const mode of ['less', 'recommended', 'extreme']) {
      const { data } = await processFiles('compress', [input], { mode });
      assert.ok(mode === 'less' ? data.length <= size : data.length < size, mode);
      size = data.length;
      const output = await PDFDocument.load(data);
      assert.deepEqual(widths(output), [400]);
      const content = output.getPage(0).node.Contents().lookup(0);
      assert.match(Buffer.from(decodePDFRawStream(content).decode()).toString(), /BT/);
    }
  } finally {
    delete globalThis.createImageBitmap;
    delete globalThis.document;
  }
});

test('Extreme compression keeps a valid PDF if the optional page renderer fails', async () => {
  const { PDFName } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.addPage([400, 500]).drawText('Keep me', { x: 20, y: 250 });
  const metadata = doc.context.stream('<data>' + ' '.repeat(50000) + '</data>', { Type: 'Metadata', Subtype: 'XML' });
  doc.catalog.set(PDFName.of('Metadata'), doc.context.register(metadata));
  const file = new File([await doc.save()], 'metadata.pdf');
  const safe = await processFiles('compress', [file], { mode: 'recommended' });
  const extreme = () => processFiles('compress', [file], { mode: 'extreme' });
  const { createCanvas } = await import('@napi-rs/canvas');
  globalThis.document = { createElement() { throw Error('Canvas unavailable'); } };
  try {
    assert.deepEqual((await extreme()).data, safe.data);
    globalThis.document.createElement = () => createCanvas(1, 1);
    const flattened = await extreme();
    assert.ok(flattened.data.length < safe.data.length);
    assert.deepEqual(widths(await PDFDocument.load(flattened.data)), [400]);
  } finally {
    delete globalThis.document;
  }
});
