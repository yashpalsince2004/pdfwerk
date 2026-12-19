import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { zipSync, strToU8 } from 'fflate';
import { documentPrint } from '../src/lib/document-print.ts';

const env=new JSDOM();
globalThis.document=env.window.document;
globalThis.DOMParser=env.window.DOMParser;
function convert(tool,parts) {
  const bytes=zipSync(Object.fromEntries(Object.entries(parts).map(([k,v])=>[k,strToU8(v)])));
  return new JSDOM(documentPrint(tool,bytes,'sample')).window.document;
}
const rels=(links)=>'<Relationships>'+Object.entries(links).map(([id,target])=>'<Relationship Id="'+id+'" Target="'+target+'"/>').join('')+'</Relationships>';
test('Word preserves paragraph order, emphasis and table cells for printing',()=>{
  const output=convert('fromword',{'word/document.xml':'<document><body><p><r><rPr><b/></rPr><t>Grüße</t></r></p><tbl><tr><tc><p><r><t>Invoice</t></r></p></tc></tr></tbl></body></document>'});
  assert.equal(output.querySelector('p b').textContent,'Grüße');
  assert.equal(output.querySelector('td').textContent,'Invoice');
});
test('PowerPoint follows presentation order and creates separate printable slides',()=>{
  const doc=convert('frompowerpoint',{'ppt/presentation.xml':'<presentation xmlns:r="urn:rel"><sldId id="27" r:id="b"/><sldId id="26" r:id="a"/></presentation>',
    'ppt/_rels/presentation.xml.rels':rels({a:'slides/first.xml',b:'slides/last.xml'}),
    'ppt/slides/first.xml':'<sld><sp><p><t>End</t></p></sp></sld>',
    'ppt/slides/last.xml':'<sld><sp><p><t>Begin</t></p></sp></sld>'});
  assert.deepEqual([...doc.querySelectorAll('.slide')].map(s=>s.textContent),['Begin','End']);
});
test('Excel prints visible sheets, shared strings, sparse columns and percentages',()=>{
  const doc=convert('fromexcel',{'xl/workbook.xml':'<workbook xmlns:r="urn:rel"><sheet name="Sales" r:id="s"/><sheet name="Private" state="hidden"/></workbook>',
    'xl/_rels/workbook.xml.rels':rels({s:'worksheets/sheet9.xml'}),
    'xl/styles.xml':'<styleSheet><cellXfs><xf/><xf numFmtId="10"/></cellXfs></styleSheet>',
    'xl/sharedStrings.xml':'<sst><si><t>Growth</t></si></sst>',
    'xl/worksheets/sheet9.xml':'<worksheet><row><c r="A1" t="s"><v>0</v></c><c r="C1" s="1"><v>0.125</v></c></row></worksheet>'});
  assert.equal(doc.querySelector('h2').textContent,'Sales');
  assert.deepEqual([...doc.querySelectorAll('td')].map(c=>c.textContent),['Growth','','12.50%']);
});
test('HTML preserves print styles and Unicode while excluding active content and external images',()=>{
  const doc=new JSDOM(documentPrint('fromhtml',strToU8('<style>p{color:red}</style><h1>नमस्ते</h1><p>A</p><script>example()</script><img src="https://example.org/logo.jpg"><iframe></iframe>'),'Note')).window.document;
  assert.equal(doc.querySelector('h1').textContent,'नमस्ते');
  assert.equal(doc.querySelectorAll('script,iframe,img[src]').length,0);
  assert.ok(doc.querySelector('meta[http-equiv]').content.includes("default-src 'none'"));
});
test('wrong office type and empty file fail before print preview',()=>{
  assert.throws(()=>convert('fromword',{'xl/workbook.xml':'<workbook/>'}));
  assert.throws(()=>documentPrint('fromhtml',new Uint8Array(),'empty'));
});

test('Word keeps the paper, inherited fonts and paragraph rules inside a borderless layout table', () => {
  const doc = convert('fromword', {
    'word/theme/theme1.xml': '<theme><majorFont><latin typeface="Gill Sans MT"/></majorFont></theme>',
    'word/styles.xml': `<styles>
      <docDefaults><pPrDefault><pPr><jc val="center"/></pPr></pPrDefault></docDefaults>
      <style styleId="Base"><rPr><rFonts asciiTheme="majorHAnsi"/><sz val="44"/><caps/></rPr></style>
      <style styleId="Heading1"><basedOn val="Base"/><pPr><pBdr><bottom val="single" sz="8" color="37B6AE" space="22"/></pBdr></pPr></style>
    </styles>`,
    'word/document.xml': `<document><body>
      <tbl><tblPr><tblW type="pct" w="5000"/><tblLayout type="fixed"/></tblPr>
      <tblGrid><gridCol w="3200"/><gridCol w="6400"/></tblGrid><tr>
        <tc><tcPr><tcMar><top w="360"/></tcMar></tcPr><sdt><sdtContent>
          <p><pPr><pStyle val="Heading1"/></pPr><r><t>Title</t></r></p>
        </sdtContent></sdt></tc>
        <tc><tbl><tr><tc><p><r><rPr><sz val="20"/><color val="112233"/></rPr><t>Text</t></r></p></tc></tr></tbl></tc>
      </tr></tbl><sectPr><pgSz w="12240" h="15840"/><pgMar left="1152" top="2074"/></sectPr>
    </body></document>`,
  });
  assert.match(doc.querySelector('style').textContent, /size:\s*612pt 792pt/);
  assert.equal(doc.querySelectorAll('table').length, 2);
  assert.match(doc.querySelector('col').style.width, /^33\.33/);
  assert.equal(doc.querySelector('td').style.paddingTop, '18pt');
  const heading = doc.querySelector('p').style;
  assert.equal(heading.fontSize, '22pt');
  assert.match(heading.fontFamily, /Gill Sans MT/);
  assert.equal(heading.textTransform, 'uppercase');
  assert.equal(heading.textAlign, 'center');
  assert.equal(heading.borderBottomWidth, '1pt');
  assert.equal(heading.paddingBottom, '22pt');
  assert.match(doc.body.innerHTML, /112233/);
  assert.doesNotMatch(doc.querySelector('style').textContent, /solid #aaa/);
});

test('Word prints grouped vector icons, first-page artwork, local header pictures and line shapes once', () => {
  const icon = `<drawing><inline><extent cx="330200" cy="330200"/><docPr descr="Contact icon"/>
    <graphic><graphicData><wgp><grpSpPr><xfrm><chOff x="0" y="0"/><chExt cx="200" cy="200"/></xfrm></grpSpPr>
    <wsp><spPr><xfrm><off x="10" y="20"/><ext cx="180" cy="160"/></xfrm>
    <custGeom><pathLst><path w="10" h="10"><moveTo><pt x="0" y="0"/></moveTo>
    <lnTo><pt x="10" y="10"/></lnTo><lnTo><pt x="10" y="0"/></lnTo><close/></path></pathLst></custGeom>
    <solidFill><schemeClr val="accent1"/></solidFill></spPr></wsp></wgp></graphicData></graphic></inline></drawing>`;
  const doc = convert('fromword', {
    'word/theme/theme1.xml': '<theme><clrScheme><accent1><srgbClr val="37B6AE"/></accent1></clrScheme></theme>',
    'word/_rels/document.xml.rels': rels({ h: 'header1.xml', f: 'footer1.xml', other: 'header2.xml' }),
    'word/header1.xml': '<hdr><p><r><drawing><inline><extent cx="127000" cy="127000"/><blip embed="logo"/></inline></drawing></r></p></hdr>',
    'word/_rels/header1.xml.rels': rels({ logo: 'media/logo.png' }),
    'word/media/logo.png': 'png',
    'word/header2.xml': '<hdr><p><r><t>Other page</t></r></p></hdr>',
    'word/footer1.xml': '<ftr><p><r><drawing><anchor><positionH relativeFrom="page"><align>center</align></positionH><positionV relativeFrom="page"><pctPosVOffset>90000</pctPosVOffset></positionV><extent cx="254000" cy="0"/><wsp><spPr><prstGeom prst="line"/><ln w="12700"/></spPr></wsp></anchor></drawing></r></p></ftr>',
    'word/document.xml': `<document><body><p><r><AlternateContent><Choice>${icon}</Choice>
      <Fallback><t>Duplicate</t></Fallback></AlternateContent></r></p>
      <sectPr><headerReference id="other" type="default"/><headerReference id="h" type="first"/>
      <footerReference id="f" type="first"/><titlePg/></sectPr></body></document>`,
  });
  assert.match(doc.querySelector('header img').src, /^data:image\/png;base64,/);
  assert.ok(doc.querySelector('footer line'));
  assert.equal(doc.querySelectorAll('main path').length, 1);
  assert.match(doc.querySelector('main').innerHTML, /#37B6AE/i);
  assert.match(doc.querySelector('main path').getAttribute('d'), /L10 10/);
  assert.doesNotMatch(doc.body.textContent, /Duplicate|Other page/);
});
