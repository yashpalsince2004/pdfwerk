// Check actual bytes as well as the picker filter. Read only a prefix before accepting an upload.
export function imageType(data: Uint8Array) {
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'jpg';
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => data[i] === b)) return 'png';
  throw Error('type');
}
export async function validateUpload(file: File, images: boolean) {
  if (!file.size) throw Error('zeroBytes');
  const valid = images ? /\.(jpe?g|png)$/i : /\.pdf$/i;
  if (!valid.test(file.name)) throw Error('type');
  const bytes = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  if (images) imageType(bytes);
  else if (!/%PDF-\d\.\d/.test(new TextDecoder().decode(bytes))) throw Error('type');
}

export function checkPage(page: number, count: number) {
  if (!Number.isSafeInteger(page) || page < 1 || page > count) throw Error('pages');
}

// Accept one-based page numbers and inclusive ranges, preserving first occurrence.
// A malformed or out-of-bounds part invalidates the entire selection.
export function parsePageNumbers(input: string, count: number): number[] {
  const pages = new Set<number>();
  for (const part of input.split(',')) {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part);
    if (!match) return [];
    const from = Number(match[1]);
    const to = Number(match[2] ?? from);
    if (from < 1 || to > count || to < from) return [];
    for (let page = from; page <= to; page++) pages.add(page);
  }
  return [...pages];
}

export function isEncrypted(error: unknown) {
  const name = (error as Error)?.name;
  return (
    name === 'PasswordException' ||
    name === 'EncryptedPDFError' ||
    /encrypted PDF|is encrypted|unsupported encryption/i.test((error as Error)?.message ?? '')
  );
}
