import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { processFiles } from '../src/lib/operations.ts';

const original = await PDFDocument.create();
original.setTitle('Private review');
original.addPage([420, 640]).drawText('Private report', { x: 24, y: 520 });
original.addPage([500, 400]);
const file = new File([await original.save()], 'report.pdf');
const protect = (password, source = file) => processFiles('protect', [source], { password });

test('Protect PDF requires the chosen password in an independent reader and preserves pages and text', async () => {
  const password = ' Grüß-dich!42 ';
  const { data, ext } = await protect(password);
  assert.equal(ext, 'pdf');
  assert.equal(Buffer.from(data).includes(Buffer.from(password)), false);
  assert.equal(Buffer.from(data).includes(Buffer.from('Private review')), false);
  for (const candidate of [undefined, password.trim(), password]) {
    const task = getDocument({ data: data.slice(), password: candidate, standardFontDataUrl: 'node_modules/pdfjs-dist/standard_fonts/' });
    try {
      if (candidate !== password) {
        await assert.rejects(task.promise, { name: 'PasswordException', code: candidate ? 2 : 1 });
        continue;
      }
      const pdf = await task.promise;
      assert.equal(pdf.numPages, 2);
      assert.equal((await pdf.getMetadata()).info.Title, 'Private review');
      const content = await (await pdf.getPage(1)).getTextContent();
      assert.equal(content.items[0].str, 'Private report');
      assert.deepEqual((await pdf.getPage(2)).view, [0, 0, 500, 400]);
    } finally {
      await task.destroy();
    }
  }
  assert.notDeepEqual(data, (await protect(password)).data);
  await assert.rejects(protect('new', new File([data], 'locked.pdf')), /encrypted/);
});

test('Protect PDF rejects empty or truncated passwords and unusable input', async () => {
  for (const password of [undefined, '', '   ', 'ä'.repeat(64)]) {
    await assert.rejects(protect(password), /password/);
  }
  await assert.rejects(protect('secret', new File(['%PDF-1.7\nbroken'], 'broken.pdf')));
  await assert.rejects(protect('secret', new File([readFileSync('tests/fixtures/password-protected.pdf')], 'locked.pdf')), /encrypted/);
  await assert.rejects(processFiles('protect', [file, file], {password:'secret'}), /single/);
});
