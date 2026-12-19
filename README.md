# PDFWerk

A static Astro website in German and English. Both homepages include the tool list as HTML. Filtering and theme switching use browser JavaScript. The PDF processing code is downloaded on demand, and selected files stay in browser memory.

## Preview

The included dist directory is a static build tested with Astro 7.4.14. Run the following from the extracted project directory on a Mac with Python 3 to preview it without installing packages.

```sh
python3 -m http.server 4321 --bind 127.0.0.1 --directory dist
```

Open http://127.0.0.1:4321/ or http://127.0.0.1:4321/en/. The site needs an HTTP server for its root-relative links, JavaScript modules and worker.

## Development

Use a current Node 24 LTS release and npm. The package manifest targets Astro 7.5.0.

```sh
npm ci
npm run dev
```

For a clean production build and the automated checks, run

```sh
npm run build
npm run check
npm test
npm run preview
```

The prebuild and predev scripts copy PDF.js resources and license notices into public. Generated files are excluded from source control.

## Site structure

- src/lib/tools.ts contains the bilingual catalog and paths. The sitemap and page metadata use the same catalog.
- src/components/Home.astro contains the landing page, search and filters.
- src/components/Layout.astro contains the language switch, theme settings, canonical URLs and structured data.
- src/pages/[...toolPath].astro renders one page per tool and language.
- src/lib/editor.ts manages local files, preview placement and downloads.
- src/lib/operations.ts, src/lib/raster.ts and src/lib/pdf-convert.ts process documents in memory.

## Protect PDF

The English and German Protect PDF pages encrypt a single file in the browser. The tool loads `@libpdf/core` on demand and writes a new AES-256 encrypted PDF. The opening password must match the confirmation and fit within 127 UTF-8 bytes. The fields clear after encryption or file removal. Keep the original file and a safe copy of the password.

## Before publishing

Serve dist at the root of https://pdfwerk.de with compression enabled. Confirm the host serves .mjs as JavaScript and .wasm as application/wasm. Check both languages, file downloads and the mobile layout on real browsers. Review the site operator details and privacy notice for the actual hosting setup. The project does not include analytics, an account system or an upload service.

Text editing adds one line per run. Each PDF can have up to three distinct drawn signatures. Click a signature thumbnail to add or remove it on the current page, or choose its pages with numbered buttons or ranges. Drag each copy to move it or drag any corner dot to resize it. Switching a copy off and back on restores its position and size. A drawn signature is a visible image without cryptographic signing. Scan compression produces image-only pages. Large documents can exceed device memory. Test copies of complex documents before relying on the output. OCR loads only same-origin assets under /ocr/ when requested. Serve .traineddata.gz as raw gzip bytes. No server receives the PDF. Offline use still depends on whether your browser has cached the necessary files. Repair rewrites readable PDF structures and cannot recover missing content. The Convert PDF menu offers JPG/PNG, DOCX, PPTX, XLSX and standalone HTML inputs. Images download directly. Office documents and HTML open a local print preview for Save as PDF. Word previews use document page measurements, inherited styles, embedded or installed fonts, tables, images and supported vector drawings in the body, headers and footers. Missing fonts, charts, complex shapes and page breaks can still differ from Word. Spreadsheet and presentation previews use simplified layouts and can omit advanced formatting, charts and unsupported media. The file limit for the print-preview tools is 16 MiB. PDF to Word, PowerPoint and Excel extract selectable text into a new DOCX, PPTX or XLSX file; scanned pages need OCR first. PDF to PDF/A-2b embeds each page as an image with an sRGB output intent, so the result is archival but no longer searchable. Pages per sheet arranges all pages on A4 sheets at 2, 4, 6, 9 or 16 per sheet and never changes the source file. Crop & resize trims pages individually with eight handles or margin fields and can scale every page to a custom or preset paper size while keeping vector content and selectable text.
