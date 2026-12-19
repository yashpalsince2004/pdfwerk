// PDF's AES-256 password algorithm uses at most 127 UTF-8 bytes. Reject
// longer input instead of silently protecting with a truncated password.
export function passwordError(password: string) {
  if (!password.trim()) return 'passwordEmpty';
  if (new TextEncoder().encode(password).length > 127) return 'passwordLong';
}

export async function protectPdf(file: File, password = '') {
  const error = passwordError(password);
  if (error) throw Error(error);
  const { PDF } = await import('@libpdf/core');
  const pdf = await PDF.load(new Uint8Array(await file.arrayBuffer()));
  if (pdf.isEncrypted) throw Error('encrypted');
  if (!pdf.getPageCount()) throw Error('noPages');
  pdf.setProtection({ userPassword: password, algorithm: 'AES-256', encryptMetadata: true });
  // A full rewrite keeps the unencrypted original out of the download.
  return pdf.save({ incremental: false });
}
