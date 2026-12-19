import { isEncrypted } from './files.ts';
import { PDFDocument } from 'pdf-lib';

export async function loadPdf(file: File) {
  try {
    const doc = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
    if (!doc.getPageCount()) throw Error('noPages');
    return doc;
  } catch (error) {
    if (isEncrypted(error)) throw Error('encrypted');
    throw error;
  }
}
