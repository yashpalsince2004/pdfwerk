<p>
  <a href="README.md"><img src="docs/images/pdfwerk.svg" alt="PDFWerk" width="158"></a>
</p>

# Changelog

## 1.6.1 · 19 December 2026

**Sign PDF now lets you place a signature across a page edge.**

![The right half of a sample signature is clipped at the right page edge](docs/images/edge.jpg)

- **Placement** — Drag a signature past any edge or use the arrow keys for small adjustments. At least half of the box stays on the page, even at a corner.
- **Resizing** — The size slider keeps the same proportion outside the page. Dragging a visible corner still respects the 50% limit.
- **Export** — The PDF clips the drawing to the page boundary shown in the preview. This also works on cropped pages and at rotations of 90°, 180° and 270°.
- **Page controls** — Switching a signature off and on restores its placement, including the part outside the page. Other pages keep their own positions.

The 50% limit uses the area of the signature box, including its transparent space. Drag the drawing back onto the page before exporting to show it in full.

### Release checks

The production build generated 54 pages in English and German. TypeScript checks and all 237 tests passed, including tests for all four edges, corner placement and rotated PDF exports.

[Cloudflare Pages ZIP](PDFWerk-Cloudflare-v1.6.1.zip) · [Feature overview](README.md)
