import { attr, child, children, escape, first, num, type Package } from './office-package.ts';
import { pt, type WordStyles } from './word-styles.ts';

export type WordPage = { width: number; height: number; top: number; bottom: number; left: number; right: number };
const emu = (value: number) => value / 12700;

// Only numeric geometry and known operations are allowed into generated SVG.
const commands = new Map([['moveTo','M'],['lnTo','L'],['cubicBezTo','C'],['quadBezTo','Q']]);
function pathData(path: Element) {
  return children(path).map(segment => {
    if (segment.localName === 'close') return 'Z';
    const command = commands.get(segment.localName);
    if (!command) return '';
    return command + children(segment, 'pt').map(p => num(p, 'x') + ' ' + num(p, 'y')).join(' ');
  }).join('');
}

function vector(node: Element, styles: WordStyles, root = true): string {
  const group = child(node, 'grpSpPr');
  const props = group ?? child(node, 'spPr');
  const xfrm = child(props, 'xfrm');
  const off = child(xfrm, 'off');
  const ext = child(xfrm, 'ext');
  const x = root ? 0 : num(off, 'x');
  const y = root ? 0 : num(off, 'y');
  const w = num(ext, 'cx') || 1;
  const h = num(ext, 'cy') || 1;
  const rot = num(xfrm, 'rot') / 60000;
  const flipX = ['true','1'].includes(attr(xfrm, 'flipH')) ? -1 : 1;
  const flipY = ['true','1'].includes(attr(xfrm, 'flipV')) ? -1 : 1;
  const transform = `translate(${x+w/2} ${y+h/2}) rotate(${rot}) scale(${flipX} ${flipY}) translate(${-w/2} ${-h/2})`;
  if (group) {
    const origin = child(xfrm, 'chOff');
    const size = child(xfrm, 'chExt');
    const sx = w / (num(size, 'cx') || w);
    const sy = h / (num(size, 'cy') || h);
    const parts = children(node).filter(s => ['wsp','sp','grpSp','wgp'].includes(s.localName));
    const content = parts.map(s => vector(s, styles, false)).join('');
    if (!content) return '';
    return `<g transform="${transform} scale(${sx} ${sy}) translate(${-num(origin,'x')} ${-num(origin,'y')})">${content}</g>`;
  }
  const preset = attr(child(props, 'prstGeom'), 'prst');
  const line = child(props, 'ln');
  const style = child(node, 'style');
  const fill = child(props, 'noFill') ? 'none' : styles.paint(child(props, 'solidFill')) || styles.paint(child(style, 'fillRef')) || 'none';
  const stroke = child(line, 'noFill') ? 'none' : styles.paint(child(line, 'solidFill')) || styles.paint(child(style, 'lnRef')) || '#000';
  const thickness = emu(num(line, 'w', line || preset === 'line' ? 12700 : 0));
  const outline = thickness ? `stroke="${stroke}" stroke-width="${thickness*4/3}" vector-effect="non-scaling-stroke"` : '';
  const paths = children(child(child(props,'custGeom'),'pathLst'), 'path');
  let shape = paths.map(path => {
    const sx = w / (num(path,'w') || w);
    const sy = h / (num(path,'h') || h);
    const ink = attr(path, 'fill') === 'none' ? 'none' : fill;
    const pen = ['0','false'].includes(attr(path,'stroke')) ? '' : outline;
    return `<path transform="scale(${sx} ${sy})" d="${pathData(path)}" fill="${ink}" fill-rule="evenodd" ${pen}/>`;
  }).join('');
  if (preset === 'line' || preset === 'straightConnector1') {
    shape = `<line x2="${num(ext,'cx',w)}" y2="${num(ext,'cy')}" ${outline}/>`;
  } else if (preset === 'ellipse') {
    shape = `<ellipse cx="${w/2}" cy="${h/2}" rx="${w/2}" ry="${h/2}" fill="${fill}" ${outline}/>`;
  } else if (preset === 'rect' || preset === 'roundRect') {
    shape = `<rect width="${w}" height="${h}" rx="${preset === 'roundRect' ? Math.min(w,h)/6 : 0}" fill="${fill}" ${outline}/>`;
  }
  return shape ? `<g transform="${transform}">${shape}</g>` : '';
}

function anchorPosition(anchor: Element, page: WordPage, width: number, height: number) {
  function axis(horizontal: boolean) {
    const pos = first(anchor, horizontal ? 'positionH' : 'positionV');
    const rel = attr(pos, 'relativeFrom');
    const margin = rel === 'margin' || rel === 'column';
    const start = margin ? horizontal ? page.left : page.top : 0;
    const end = margin ? horizontal ? page.right : page.bottom : 0;
    const available = (horizontal ? page.width : page.height) - start - end;
    const remaining = available - (horizontal ? width : height);
    const align = child(pos, 'align')?.textContent;
    const percent = child(pos, horizontal ? 'pctPosHOffset' : 'pctPosVOffset');
    if (align === 'center') return start + remaining / 2;
    if (align === 'right' || align === 'bottom') return start + remaining;
    if (percent && Number.isFinite(Number(percent.textContent))) return start + available * Number(percent.textContent) / 100000;
    const offset = Number(child(pos, 'posOffset')?.textContent);
    return start + (Number.isFinite(offset) ? emu(offset) : 0);
  }
  return `position:absolute;left:${pt(axis(true))};top:${pt(axis(false))};z-index:${attr(anchor,'behindDoc') === '1' ? -1 : 1};`;
}

export function drawing(el: Element, pkg: Package, rels: Map<string, string>, styles: WordStyles, page: WordPage) {
  const anchor = child(el, 'anchor');
  const box = anchor ?? child(el, 'inline') ?? el;
  const extent = child(box, 'extent');
  const width = emu(num(extent,'cx'));
  const height = emu(num(extent,'cy'));
  const desc = child(box,'docPr');
  const label = escape(attr(desc,'descr') || attr(desc,'name'));
  const size = extent ? `width:${pt(width)};height:${pt(height)};` : '';
  const position = anchor ? anchorPosition(anchor, page, width, height) : '';
  const graphic = first(box, 'wgp') || first(box, 'wsp');
  let body = '';
  if (graphic) {
    const shapes = vector(graphic, styles);
    const ext = child(child(child(graphic,'grpSpPr') ?? child(graphic,'spPr'), 'xfrm'), 'ext');
    const w = num(ext, 'cx') || num(extent, 'cx') || 1;
    const h = num(ext, 'cy') || num(extent, 'cy') || 1;
    if (shapes) body = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${label}">${shapes}</svg>`;
  }
  if (!body) {
    for (const tag of ['svgBlip','blip','imagedata']) {
      const item = first(box, tag);
      if (!item) continue;
      body = pkg.image(rels.get(attr(item, 'embed') || attr(item, 'id')));
      if (body) break;
    }
  }
  return body ? `<span class="word-drawing" style="${position}${size}">${body}</span>` : '';
}
