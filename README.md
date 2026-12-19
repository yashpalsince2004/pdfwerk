<h1 align="center">
  <img src="docs/images/pdfwerk.svg" width="232" alt="PDFWerk">
</h1>

<p align="center">
  <strong>26 free PDF tools that run in your browser.</strong><br>
  Your files stay on your device. No account required.
</p>

<p align="center">
  <a href="https://pdfwerk.de/en/">English</a> &nbsp;·&nbsp;
  <a href="https://pdfwerk.de/">Deutsch</a> &nbsp;·&nbsp;
  <a href="PDFWerk-Cloudflare-v1.6.1.zip">Cloudflare ZIP v1.6.1</a> &nbsp;·&nbsp;
  <a href="CHANGELOG.md">Changelog</a>
</p>

![PDFWerk homepage with search, category filters and the first four tools](docs/images/home.jpg)

## New in 1.6.1

**Signatures can cross the page edge.** Drag up to half of a signature box off the page to crop it. At a corner, both edges share the same 50% limit. Drag it back to reveal the full drawing. The downloaded PDF matches the preview, including on rotated pages.

[Open Sign PDF](https://pdfwerk.de/en/sign-pdf/) · [See the edge example](CHANGELOG.md)

## All 26 tools

Press `/` on the homepage to search by an English or German tool name. Choose a category to narrow the results.

| Task | What you can do |
| --- | --- |
| **Organize** | Merge files, split a PDF by page range, reorder pages, crop or resize pages, and arrange multiple pages per sheet. |
| **Optimize** | Compress a file, repair readable parts of a damaged PDF, or use English or German OCR to make scans searchable. |
| **Create a PDF** | Combine JPG or PNG images, or turn Word, PowerPoint, Excel and standalone HTML files into PDFs. |
| **Convert a PDF** | Export pages as JPG images, extract text into Word, PowerPoint or Excel, or create an image-based PDF/A-2b file. |
| **Edit and protect** | Add text, draw signatures, set a password, rotate pages, extract or delete pages, add page numbers, and apply a text or image watermark. |

## Inside the editor

| [Sign PDF](https://pdfwerk.de/en/sign-pdf/) | [Organize PDF](https://pdfwerk.de/en/organize-pdf/) |
| --- | --- |
| [![A sample approval form with a signature on pages 1–3 and 6](docs/images/sign.jpg)](docs/images/sign.jpg) | [![Dark mode showing ten thumbnails with page 4 moved ahead of page 3](docs/images/organize.jpg)](docs/images/organize.jpg) |
| Enter `1-3,6` to sign four pages. Drag each copy into place and use a corner dot to resize it. | Drag a thumbnail or use the arrows. The original page numbers make it easy to check the new order. |

**Signing more than once**

Draw up to three signatures with a mouse or finger. Each has its own page selection. Use numbered buttons for up to three pages, or type page numbers and ranges for longer PDFs. Click a thumbnail to add or remove a signature on the current page. Switching it back on restores its size and position.

<details>
<summary><strong>File formats and limits</strong></summary>

- **Office and HTML** — Open a DOCX, PPTX, XLSX or standalone HTML file up to 16 MiB. Check the local print preview and choose **Save as PDF**. Missing fonts, charts, complex shapes and page breaks can affect the layout.
- **Text and scans** — PDF to Office uses selectable text. Run OCR on scans first. Extreme compression can turn text into images, and the PDF/A-2b export creates image-only pages.
- **Signing and protection** — A drawn signature is a visible image. It does not create a digital certificate. Protect PDF uses AES-256 and accepts an opening password of up to 127 UTF-8 bytes. Keep the original and save your password separately.
- **Editing and printing** — Add one line of text per run. Crop pages individually or resize the document. Print 2, 4, 6, 9 or 16 pages per sheet, or choose a custom grid.
- **Large or damaged files** — Browser memory limits the size of a job. Split large documents into smaller parts. Repair can rebuild readable structures but cannot recover missing content.

</details>

## Deploy to Cloudflare Pages

Download [PDFWerk-Cloudflare-v1.6.1.zip](PDFWerk-Cloudflare-v1.6.1.zip) and upload it directly to Cloudflare Pages. The archive contains the production site with `index.html` and `_headers` at its root.

For a source build, use `npm run build` and publish `dist/`. Serve the site from the domain root. Check the German homepage at `/` and the English homepage at `/en/`.

<details>
<summary><strong>Local development and checks</strong></summary>

Use Node.js 24 and npm. The project uses Astro 7.5 and TypeScript.

```sh
npm ci
npm run dev
```

Open [localhost:4321](http://localhost:4321/). Build before testing because the editor tests load the generated HTML.

```sh
npm run build
npm run check
npm test
npm run preview
```

To preview an extracted deployment ZIP without Node.js, run `python3 -m http.server 4321 --bind 127.0.0.1` from the folder containing `index.html`.

**Project map**

- [Tool catalog](src/lib/tools.ts) defines both languages, categories and routes.
- [Homepage](src/components/Home.astro) and [layout](src/components/Layout.astro) handle search, navigation and themes.
- [Tool pages](src/pages/%5B...toolPath%5D.astro) and [editor](src/lib/editor.ts) handle file selection, previews and downloads.
- [Signature placement](src/lib/signature-layout.ts) is shared by the [editor controls](src/lib/signatures.ts) and [PDF export](src/lib/operations.ts).

**Hosting checks**

The build copies PDF.js resources and license notices into the site. Serve `.mjs` as JavaScript, `.wasm` as `application/wasm`, and `.traineddata.gz` as raw gzip bytes. OCR loads its language files from `/ocr/` on demand. Offline use depends on cached assets. Before publishing, check the operator and privacy information for your host.

</details>
