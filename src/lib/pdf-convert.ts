// Client-side PDF to Word/PowerPoint/Excel/PDF-A conversion.
import { zipSync, strToU8 } from 'fflate';
import { PDFDocument, PDFHexString, PDFName, PDFString } from 'pdf-lib';
import { extractText, type TextLine, type TextPage } from './raster.ts';
import { SRGB_ICC_BASE64 } from './srgb.ts';

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const SML = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const WML = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const NS = `xmlns:a="${A}" xmlns:r="${R}" xmlns:p="${P}"`;

const escapeXml = (value: string) =>
  value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const relationship = (id: string, type: string, target: string) =>
  `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`;

function checkText(pages: TextPage[]) {
  if (!pages.some((page) => page.lines.length)) throw Error('noTextToOffice');
  const lines = pages.reduce((count, page) => count + page.lines.length, 0);
  const chars = pages.reduce(
    (count, page) => count + page.lines.reduce((n, line) => n + line.text.length, 0),
    0,
  );
  if (lines > 30000 || chars > 2_000_000 || pages.some((page) => page.lines.length > 5000))
    throw Error('large');
}

function zip(files: Record<string, string>) {
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([name, body]) => [name, strToU8(body)])),
    { level: 6 },
  );
}

function coreProps(title: string) {
  const now = new Date().toISOString();
  return `${XML_DECL}
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${escapeXml(title)}</dc:title><dc:creator>PDFWerk</dc:creator><cp:lastModifiedBy>PDFWerk</cp:lastModifiedBy>
<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>
</cp:coreProperties>`;
}

function appProps() {
  return `${XML_DECL}
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>PDFWerk</Application></Properties>`;
}

function buildDocx(pages: TextPage[], title: string) {
  const body: string[] = [];
  pages.forEach((page, index) => {
    if (index) body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    if (!page.lines.length) body.push('<w:p/>');
    for (const line of page.lines) {
      body.push(
        `<w:p><w:r><w:t xml:space="preserve">${escapeXml(line.text)}</w:t></w:r></w:p>`,
      );
    }
  });
  const document = `${XML_DECL}
<w:document xmlns:w="${WML}"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const contentTypes = `${XML_DECL}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const rootRels = `${XML_DECL}
<Relationships xmlns="${REL}">${relationship('rId1', `${OFFICE_REL}/officeDocument`, 'word/document.xml')}${relationship('rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml')}${relationship('rId3', `${OFFICE_REL}/extended-properties`, 'docProps/app.xml')}</Relationships>`;
  return zip({
    '[Content_Types].xml': contentTypes,
    '_rels/.rels': rootRels,
    'word/document.xml': document,
    'docProps/core.xml': coreProps(title),
    'docProps/app.xml': appProps(),
  });
}

const group =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

const SLIDE_W = 12192000;
const SLIDE_H = 6858000;
const EMU_PER_POINT = 12700;

function slideShape(line: TextLine, page: TextPage, index: number, scale: number, left: number, top: number) {
  const x = Math.round(left + line.x * EMU_PER_POINT * scale);
  const y = Math.round(top + (line.y - line.size) * EMU_PER_POINT * scale);
  const width = Math.max(
    line.width || line.text.length * line.size * 0.6,
    line.size * 0.6,
  );
  const cx = Math.max(1, Math.round(width * EMU_PER_POINT * scale));
  const cy = Math.max(EMU_PER_POINT, Math.round(line.size * 1.35 * EMU_PER_POINT * scale));
  const size = Math.max(100, Math.round(line.size * scale * 100));
  return `<p:sp><p:nvSpPr><p:cNvPr id="${index + 2}" name="Text ${index + 1}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="${size}"/><a:t xml:space="preserve">${escapeXml(line.text)}</a:t></a:r></a:p></p:txBody></p:sp>`;
}

function slideXml(page: TextPage, number: number) {
  const scale = Math.min(
    SLIDE_W / (page.width * EMU_PER_POINT),
    SLIDE_H / (page.height * EMU_PER_POINT),
  );
  const left = Math.round((SLIDE_W - page.width * EMU_PER_POINT * scale) / 2);
  const top = Math.round((SLIDE_H - page.height * EMU_PER_POINT * scale) / 2);
  const shapes = page.lines
    .map((line, index) => slideShape(line, page, index, scale, left, top))
    .join('');
  return `${XML_DECL}
<p:sld ${NS}><p:cSld><p:spTree>${group}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

function themeXml() {
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const line = `<a:ln w="6350" cap="flat" cmpd="sng" algn="ctr">${solid}<a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>`;
  return `${XML_DECL}
<a:theme xmlns:a="${A}" name="PDFWerk"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst>${solid}${solid}${solid}</a:fillStyleLst><a:lnStyleLst>${line}${line}${line}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${solid}${solid}${solid}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}

function buildPptx(pages: TextPage[], title: string) {
  const contentTypes = `${XML_DECL}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${pages
    .map(
      (_, index) =>
        `<Override PartName="/ppt/slides/slide${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
    )
    .join('')}</Types>`;
  const rootRels = `${XML_DECL}
<Relationships xmlns="${REL}">${relationship('rId1', `${OFFICE_REL}/officeDocument`, 'ppt/presentation.xml')}${relationship('rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml')}${relationship('rId3', `${OFFICE_REL}/extended-properties`, 'docProps/app.xml')}</Relationships>`;
  const presentation = `${XML_DECL}
<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${pages
    .map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 2}"/>`)
    .join('')}</p:sldIdLst><p:sldSz cx="${SLIDE_W}" cy="${SLIDE_H}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  const presentationRels = `${XML_DECL}
<Relationships xmlns="${REL}">${relationship('rId1', `${OFFICE_REL}/slideMaster`, 'slideMasters/slideMaster1.xml')}${pages
    .map((_, index) => relationship(`rId${index + 2}`, `${OFFICE_REL}/slide`, `slides/slide${index + 1}.xml`))
    .join('')}</Relationships>`;
  const master = `${XML_DECL}
<p:sldMaster ${NS}><p:cSld><p:spTree>${group}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;
  const masterRels = `${XML_DECL}
<Relationships xmlns="${REL}">${relationship('rId1', `${OFFICE_REL}/slideLayout`, '../slideLayouts/slideLayout1.xml')}${relationship('rId2', `${OFFICE_REL}/theme`, '../theme/theme1.xml')}</Relationships>`;
  const layout = `${XML_DECL}
<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${group}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  const layoutRels = `${XML_DECL}
<Relationships xmlns="${REL}">${relationship('rId1', `${OFFICE_REL}/slideMaster`, '../slideMasters/slideMaster1.xml')}</Relationships>`;
  const files: Record<string, string> = {
    '[Content_Types].xml': contentTypes,
    '_rels/.rels': rootRels,
    'ppt/presentation.xml': presentation,
    'ppt/_rels/presentation.xml.rels': presentationRels,
    'ppt/slideMasters/slideMaster1.xml': master,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': masterRels,
    'ppt/slideLayouts/slideLayout1.xml': layout,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': layoutRels,
    'ppt/theme/theme1.xml': themeXml(),
    'docProps/core.xml': coreProps(title),
    'docProps/app.xml': appProps(),
  };
  pages.forEach((page, index) => {
    files[`ppt/slides/slide${index + 1}.xml`] = slideXml(page, index + 1);
    files[`ppt/slides/_rels/slide${index + 1}.xml.rels`] = `${XML_DECL}
<Relationships xmlns="${REL}">${relationship('rId1', `${OFFICE_REL}/slideLayout`, '../slideLayouts/slideLayout1.xml')}</Relationships>`;
  });
  return zip(files);
}

function buildXlsx(pages: TextPage[], title: string) {
  const rows: string[] = [];
  let row = 0;
  pages.forEach((page, index) => {
    if (index) rows.push(`<row r="${++row}"/>`);
    rows.push(
      `<row r="${++row}"><c r="A${row}" t="inlineStr"><is><t xml:space="preserve">Page ${index + 1}</t></is></c></row>`,
    );
    for (const line of page.lines) {
      rows.push(
        `<row r="${++row}"><c r="A${row}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(line.text.slice(0, 32767))}</t></is></c></row>`,
      );
    }
  });
  const contentTypes = `${XML_DECL}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`;
  const rootRels = `${XML_DECL}
<Relationships xmlns="${REL}">${relationship('rId1', `${OFFICE_REL}/officeDocument`, 'xl/workbook.xml')}${relationship('rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml')}${relationship('rId3', `${OFFICE_REL}/extended-properties`, 'docProps/app.xml')}</Relationships>`;
  const workbook = `${XML_DECL}
<workbook xmlns="${SML}" xmlns:r="${R}"><sheets><sheet name="PDFWerk" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const workbookRels = `${XML_DECL}
<Relationships xmlns="${REL}">${relationship('rId1', `${OFFICE_REL}/worksheet`, 'worksheets/sheet1.xml')}</Relationships>`;
  const sheet = `${XML_DECL}
<worksheet xmlns="${SML}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:A${row}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="1" width="120" customWidth="1"/></cols><sheetData>${rows.join('')}</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  return zip({
    '[Content_Types].xml': contentTypes,
    '_rels/.rels': rootRels,
    'xl/workbook.xml': workbook,
    'xl/_rels/workbook.xml.rels': workbookRels,
    'xl/worksheets/sheet1.xml': sheet,
    'docProps/core.xml': coreProps(title),
    'docProps/app.xml': appProps(),
  });
}

function base64Bytes(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function xmpMetadata(title: string, now: Date) {
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"><pdfaid:part>2</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance></rdf:Description><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(title)}</rdf:li></rdf:Alt></dc:title><dc:creator><rdf:Seq><rdf:li>PDFWerk</rdf:li></rdf:Seq></dc:creator></rdf:Description><rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/"><xmp:CreatorTool>PDFWerk</xmp:CreatorTool><xmp:CreateDate>${now.toISOString()}</xmp:CreateDate><xmp:ModifyDate>${now.toISOString()}</xmp:ModifyDate></rdf:Description><rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/"><pdf:Producer>PDFWerk</pdf:Producer></rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`;
}

export async function pdfToWord(file: File) {
  const pages = await extractText(file);
  checkText(pages);
  return { data: buildDocx(pages, file.name), ext: 'docx' };
}

export async function pdfToPowerPoint(file: File) {
  const pages = await extractText(file);
  checkText(pages);
  return { data: buildPptx(pages, file.name), ext: 'pptx' };
}

export async function pdfToExcel(file: File) {
  const pages = await extractText(file);
  checkText(pages);
  return { data: buildXlsx(pages, file.name), ext: 'xlsx' };
}

export async function pdfToPdfa(file: File) {
  const { renderPages, jpg } = await import('./raster.ts');
  const out = await PDFDocument.create();
  await renderPages(file, null, 2400, async (canvas, _index, width, height) => {
    const image = await out.embedJpg(await jpg(canvas, 0.9));
    out.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  });
  const now = new Date();
  out.setTitle(file.name);
  out.setAuthor('PDFWerk');
  out.setCreator('PDFWerk');
  out.setProducer('PDFWerk');
  out.setCreationDate(now);
  out.setModificationDate(now);

  const profile = out.context.stream(base64Bytes(SRGB_ICC_BASE64), {
    N: 3,
    Alternate: PDFName.of('DeviceRGB'),
  });
  const outputIntent = out.context.register(
    out.context.obj({
      Type: PDFName.of('OutputIntent'),
      S: PDFName.of('GTS_PDFA1'),
      OutputConditionIdentifier: PDFString.of('sRGB IEC61966-2.1'),
      Info: PDFString.of('sRGB IEC61966-2.1'),
      RegistryName: PDFString.of('http://www.color.org'),
      DestOutputProfile: out.context.register(profile),
    }),
  );
  out.catalog.set(PDFName.of('OutputIntents'), out.context.obj([outputIntent]));
  const metadata = out.context.register(
    out.context.stream(strToU8(xmpMetadata(file.name, now)), {
      Type: PDFName.of('Metadata'),
      Subtype: PDFName.of('XML'),
    }),
  );
  out.catalog.set(PDFName.of('Metadata'), metadata);
  const id = PDFHexString.of(
    Array.from({ length: 16 }, () => Math.floor(Math.random() * 256).toString(16).padStart(2, '0')).join(''),
  );
  out.context.trailerInfo.ID = out.context.obj([id, id]);

  return {
    data: await out.save({ useObjectStreams: true, addDefaultPage: false }),
    ext: 'pdf',
  };
}
