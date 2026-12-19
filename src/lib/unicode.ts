import {
  beginText,
  endText,
  PDFHexString,
  PDFString,
  popGraphicsState,
  pushGraphicsState,
  setFontAndSize,
  setTextMatrix,
  setTextRenderingMode,
  showText,
  TextRenderingMode,
  type PDFPage,
} from 'pdf-lib';

// Tesseract 5.5.3 tessdata/pdf.ttf (Apache 2.0). The glyph is invisible;
// a PDF ToUnicode map supplies the original Unicode text to search and copy.
const glyphless = Uint8Array.from(
  atob(
    'AAEAAAAKAIAAAwAgT1MvMlbeyJQAAAEoAAAAYGNtYXAACgA0AAABkAAAAB5nbHlmFSJBJAAAAbgAAAAYaGVhZAt48WUAAACsAAAANmhoZWEMAgQCAAAA5AAAACRobXR4BAAAAAAAAYgAAAAIbG9jYQAMAAAAAAGwAAAABm1heHAABAAFAAABCAAAACBuYW1l8usW2gAAAdAAAABLcG9zdAABAAEAAAIcAAAAIAABAAAAAQAAsJRxEF8PPPUEBwgAAAAAAM+a/G4AAAAA1MOn8gAAAAAEAAgAAAAAEAACAAAAAAAAAAEAAAgA//8AAAQAAAAAAAQAAAEAAAAAAAAAAAAAAAAAAAACAAEAAAACAAQAAQAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAwAAAZAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAQABAAAAAAAAAAAAAAAAAAAAAAAAAAAAR09PRwBAAAAAAAAB//8AAAABAAGAAAAAAAAAAAAAAAAAAAABAAAAAAAABAAAAAAAAAIAAQAAAAAAFAADAAAAAAAUAAYACgAAAAAAAAAAAAAAAAAMAAAAAQAAAAAEAAgAAAMAADEhESEEAPwACAAAAAADACoAAAADAAAABQAWAAAAAQAAAAAABQALABYAAwABBAkABQAWAAAAVgBlAHIAcwBpAG8AbgAgADEALgAwVmVyc2lvbiAxLjAAAAEAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAA=',
  ),
  (c) => c.charCodeAt(0),
);
const hex = (num: number) => num.toString(16).padStart(4, '0');
const utf16 = (c: string) => PDFHexString.fromText(c).asString().slice(4);
export function unicodeWriter(page: PDFPage, alphabet: Set<string>) {
  const ctx = page.doc.context;
  const codes = new Map([...alphabet].map((c, i) => [c, hex(i + 1)]));
  const mappings = [...codes].map(([c, id]) => '<' + id + '> <' + utf16(c) + '>');
  const sections = [];
  for (let i = 0; i < mappings.length; i += 100) {
    const part = mappings.slice(i, i + 100);
    sections.push(part.length + ' beginbfchar', ...part, 'endbfchar');
  }
  const cmap = [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /PDFWerkUnicode def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
    ...sections,
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  ].join('\n');
  const name = 'GlyphLessFont';
  const descriptor = ctx.register(
    ctx.obj({
      Type: 'FontDescriptor',
      FontName: name,
      Flags: 5,
      FontBBox: [0, 0, 500, 1000],
      ItalicAngle: 0,
      Ascent: 1000,
      Descent: -1,
      CapHeight: 1000,
      StemV: 80,
      FontFile2: ctx.register(ctx.flateStream(glyphless, { Length1: glyphless.length })),
    }),
  );
  const glyphs = new Uint8Array(2 * (codes.size + 1));
  for (let i = 3; i < glyphs.length; i += 2) glyphs[i] = 1;
  const descendant = ctx.register(
    ctx.obj({
      Type: 'Font',
      Subtype: 'CIDFontType2',
      BaseFont: name,
      FontDescriptor: descriptor,
      DW: 500,
      CIDSystemInfo: {
        Registry: PDFString.of('Adobe'),
        Ordering: PDFString.of('Identity'),
        Supplement: 0,
      },
      CIDToGIDMap: ctx.register(ctx.flateStream(glyphs)),
    }),
  );
  const ref = ctx.register(
    ctx.obj({
      Type: 'Font',
      Subtype: 'Type0',
      BaseFont: name,
      Encoding: 'Identity-H',
      DescendantFonts: [descendant],
      ToUnicode: ctx.register(ctx.flateStream(cmap)),
    }),
  );
  const key = page.node.newFontDictionary('OCR', ref);
  return (word: string, x: number, y: number, angle: number, w: number, h: number) => {
    const chars = [...word];
    const encoded = PDFHexString.of(chars.map((c) => codes.get(c)).join(''));
    const a = (angle * Math.PI) / 180,
      sx = (2 * w) / chars.length;
    page.pushOperators(
      pushGraphicsState(),
      beginText(),
      setFontAndSize(key, 1),
      setTextRenderingMode(TextRenderingMode.Invisible),
      setTextMatrix(sx * Math.cos(a), sx * Math.sin(a), -h * Math.sin(a), h * Math.cos(a), x, y),
      showText(encoded),
      endText(),
      popGraphicsState(),
    );
  };
}
