import { attr, child, children, escape, first, frame, num, type Package } from './office-package.ts';
import { drawing, type WordPage } from './word-drawing.ts';
import { enabled, pt, val, wordStyles } from './word-styles.ts';
import { wordTable } from './word-table.ts';

function dimensions(section?: Element): WordPage {
  const size = child(section, 'pgSz');
  const margin = child(section, 'pgMar');
  return {
    width: num(size, 'w', 12240) / 20,
    height: num(size, 'h', 15840) / 20,
    top: Math.abs(num(margin, 'top', 1440)) / 20,
    bottom: Math.abs(num(margin, 'bottom', 1440)) / 20,
    left: num(margin, 'left', 1440) / 20,
    right: num(margin, 'right', 1440) / 20,
  };
}

export function wordPrint(pkg: Package, title: string) {
  const path = 'word/document.xml';
  const document = pkg.xml(path);
  const body = first(document,'body');
  if (!body) throw Error('format');
  const section = child(body,'sectPr');
  const margin = child(section, 'pgMar');
  const page = dimensions(section);
  const styles = wordStyles(pkg);
  const relationships = pkg.relationships(path);
  const separateFirst = enabled(child(section, 'titlePg'));
  const unsupported = new Set<string>();

  // Headers, footers and the main document each have their own relationship IDs.
  function part(root: Element, file: string, headerOrFooter = false) {
    const rels = file === path ? relationships : pkg.relationships(file);
    const anchored: string[] = [];
    function render(el: Element): string {
      const contents = () => children(el).map(render).join('');
      switch (el.localName) {
        case 'pPr': case 'rPr': case 'sectPr': case 'sdtPr': case 'sdtEndPr':
        case 'del': case 'moveFrom': case 'instrText': case 'proofErr': case 'bookmarkStart':
        case 'bookmarkEnd': case 'fldChar': case 'lastRenderedPageBreak':
          return '';
        case 't': return escape(el.textContent ?? '');
        case 'tab': return '&#9;';
        case 'noBreakHyphen': return '&#8209;';
        case 'softHyphen': return '&shy;';
        case 'cr': return '<br>';
        case 'br': return attr(el,'type') === 'page' ? '<br class="page-break">' : '<br>';
        case 'sdt': {
          const content = child(el, 'sdtContent');
          return content ? render(content) : '';
        }
        case 'p': {
          const content = contents();
          const css = styles.paragraph(child(el,'pPr'));
          return `<p style="${css}"${content ? '' : ' class="empty"'}>${content || '<br>'}</p>`;
        }
        case 'r': {
          const props = child(el, 'rPr');
          let content = contents();
          if (!content || !props) return content;
          const inherited = styles.chain(val(child(props,'rStyle')), 'character');
          const css = styles.textStyle([...inherited.map(s => child(s, 'rPr')), props]);
          for (const tag of ['b','i','u']) {
            if (enabled(child(props, tag))) content = '<' + tag + '>' + content + '</' + tag + '>';
          }
          return css ? `<span style="${css}">${content}</span>` : content;
        }
        case 'tbl': return wordTable(el, styles, render);
        case 'AlternateContent': {
          const choice = child(el, 'Choice');
          const fallback = child(el, 'Fallback');
          const count = anchored.length;
          const content = choice ? render(choice) : '';
          return content || anchored.length > count || !fallback ? content : render(fallback);
        }
        case 'drawing': case 'pict': {
          const result = drawing(el, pkg, rels, styles, page);
          const box = first(el,'txbxContent');
          const text = box ? render(box) : '';
          if (!result && !text) unsupported.add('drawing');
          if (headerOrFooter && child(el,'anchor') && result) {
            anchored.push(result);
            return text;
          }
          return result + text;
        }
        case 'imagedata': case 'blip':
          return pkg.image(rels.get(attr(el,'embed') || attr(el,'id')));
        case 'object': case 'altChunk': case 'oMath': case 'chart':
          unsupported.add(el.localName);
          return contents();
        default: return contents();
      }
    }
    const html = render(root);
    return { html, anchored: anchored.join('') };
  }

  function pagePart(tag: 'header'|'footer', kind: string) {
    const ref = children(section, tag + 'Reference').find(el => (attr(el,'type') || 'default') === kind);
    const file = relationships.get(attr(ref,'id'));
    if (!file || !pkg.parts[file]) return '';
    const { html, anchored } = part(pkg.xml(file).documentElement, file, true);
    return `<${tag}>${anchored}<div>${html}</div></${tag}>`;
  }
  const decorations = (kind: string) => pagePart('header',kind) + pagePart('footer',kind);
  const regular = decorations('default');
  const initial = separateFirst ? decorations('first') : regular;
  const content = part(body, path).html;
  const shell = (art: string, html: string) =>
    `<article class="word-page">${art}<main>${html}</main></article>`;
  const warning = unsupported.size ? '<meta name="unsupported-word-content" content="true">' : '';
  const output = shell(initial, content) + '<template id="word-next">' + shell(regular, '') + '</template>';
  const css = styles.fonts + `
    @page { size: ${pt(page.width)} ${pt(page.height)}; margin: 0; }
    * { box-sizing:border-box; }
    body { margin:0; font:10pt/1.16 'Times New Roman',serif; color:#000; overflow-wrap:break-word;
      print-color-adjust:exact; -webkit-print-color-adjust:exact; }
    .word-page { position:relative; isolation:isolate; width:${pt(page.width)}; min-height:${pt(page.height)};
      padding:${pt(page.top)} ${pt(page.right)} ${pt(page.bottom)} ${pt(page.left)};
      background:white; box-decoration-break:clone; }
    .word-page + .word-page { break-before:page; }
    main { display:flow-root; }
    header > div,footer > div { position:absolute; left:${pt(page.left)}; right:${pt(page.right)}; }
    header > div { top:${pt(num(margin,'header',720)/20)}; }
    footer > div { bottom:${pt(num(margin,'footer',720)/20)}; }
    p { margin:0; white-space:pre-wrap; tab-size:48px; }
    table { border-collapse:collapse; max-width:100%; }
    td { vertical-align:top; padding:0; }
    td > table + p.empty:last-child { display:none; }
    .page-break { break-after:page; }
    .word-drawing { display:inline-block; vertical-align:baseline; line-height:0; }
    .word-drawing > svg,.word-drawing > img { display:block; width:100%; height:100%; overflow:visible; }
    .word-drawing > svg { min-height:1px; min-width:1px; }
    @media screen {
      html { background:#e9ebef; }
      body { margin:auto; width:${pt(page.width)}; zoom:var(--word-fit,1); }
      .word-page + .word-page { margin-top:12pt; }
    }
  `;
  return frame(warning + output, css, title, false);
}
