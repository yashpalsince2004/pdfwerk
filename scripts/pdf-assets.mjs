import { cpSync } from 'node:fs';
// PDF.js fetches these resources only when the selected document needs them.
for (const folder of ['standard_fonts', 'cmaps', 'wasm', 'iccs']) {
  cpSync('node_modules/pdfjs-dist/' + folder, 'public/pdfjs/' + folder, { recursive: true });
}
for (const [name, license] of Object.entries({
  geist: '@fontsource-variable/geist/LICENSE',
  pdfjs: 'pdfjs-dist/LICENSE',
  libpdf: '@libpdf/core/LICENSE.md',
  pdflib: 'pdf-lib/LICENSE.md',
  fflate: 'fflate/LICENSE',
})) {
  cpSync('node_modules/' + license, 'public/licenses/' + name + '.txt');
}
