import { attr, base64, child, children, descendants, first, num, type Package } from './office-package.ts';

export const pt = (n: number) => +n.toFixed(4) + 'pt';
export const val = (el?: Element) => attr(el, 'val');
export const enabled = (el?: Element) => !!el && !['0','false','off','none','nil'].includes(val(el));
const hex = (s: string) => /^[0-9a-f]{6}$/i.test(s) ? '#' + s : '';
const face = (s: string) => /^[\p{L}\p{M}\p{N} ._()+-]{1,100}$/u.test(s) ? s : '';

// Individual attributes of spacing and indentation may inherit from different styles.
type Properties = (Element | undefined)[];
export function prop(layers: Properties, key: string, attribute?: string) {
  for (let i = layers.length - 1; i >= 0; i--) {
    const item = child(layers[i], key);
    if (item && (!attribute || attr(item, attribute))) return item;
  }
}

function embeddedFonts(pkg: Package) {
  const path = 'word/fontTable.xml';
  if (!pkg.parts[path]) return '';
  const rels = pkg.relationships(path);
  const seen = new Set<string>();
  let css = '';
  for (const font of descendants(pkg.xml(path), 'font')) {
    const family = face(attr(font, 'name'));
    if (!family) continue;
    for (const item of children(font)) {
      if (!/^embed(Regular|Bold|Italic|BoldItalic)$/.test(item.localName)) continue;
      const file = rels.get(attr(item, 'id'));
      if (!file || seen.has(file) || !/\.(odttf|ttf|otf|woff2?)$/i.test(file) || !pkg.parts[file]) continue;
      seen.add(file);
      const data = pkg.parts[file].slice();
      // Word obfuscates the first 32 bytes with a reversed GUID repeated twice.
      const key = attr(item, 'fontKey').replace(/[{}-]/g, '');
      if (/^[a-f0-9]{32}$/i.test(key)) {
        const mask = key.match(/../g)!.reverse().map(byte => parseInt(byte, 16));
        for (let i = 0; i < Math.min(32, data.length); i++) data[i] ^= mask[i % 16];
      }
      const format = file.split('.').pop()!.toLowerCase().replace('odttf', 'ttf');
      css += `@font-face{font-family:'${family}';font-weight:${item.localName.includes('Bold') ? 'bold' : 'normal'};
        font-style:${item.localName.includes('Italic') ? 'italic' : 'normal'};src:url(data:font/${format};base64,${base64(data)})}`;
    }
  }
  return css;
}

export function wordStyles(pkg: Package) {
  const theme = pkg.parts['word/theme/theme1.xml'] ? pkg.xml('word/theme/theme1.xml') : null;
  const fonts = new Map(['major', 'minor'].map(key => [
    key, face(attr(theme ? child(first(theme, key + 'Font'), 'latin') : undefined, 'typeface')),
  ]));
  const palette = new Map<string, string>();
  for (const slot of children(theme ? first(theme, 'clrScheme') : undefined)) {
    const color = slot.firstElementChild ?? undefined;
    palette.set(slot.localName, hex(attr(color, 'lastClr')) || hex(val(color)));
  }
  const aliases = new Map(Object.entries({
    bg1:'lt1', bg2:'lt2', tx1:'dk1', tx2:'dk2', light1:'lt1', light2:'lt2', dark1:'dk1', dark2:'dk2',
  }));
  const themed = (key: string) => palette.get(aliases.get(key) ?? key) || '';
  const color = (el: Element | undefined, key = 'color') =>
    hex(attr(el, key)) || themed(attr(el, key === 'fill' ? 'themeFill' : 'themeColor'));

  function paint(fill?: Element) {
    const scheme = child(fill, 'schemeClr');
    const rgb = hex(val(child(fill, 'srgbClr'))) || themed(val(scheme)) || hex(attr(child(fill, 'sysClr'), 'lastClr'));
    if (!rgb || !scheme) return rgb;
    const mod = num(child(scheme, 'lumMod'), 'val', 100000) / 100000;
    const off = num(child(scheme, 'lumOff'), 'val') / 100000;
    if (mod === 1 && off === 0) return rgb;
    const channels = rgb.slice(1).match(/../g)!.map(s => Math.min(255, Math.max(0, Math.floor(parseInt(s, 16) * mod + 255 * off))));
    return 'rgb(' + channels.join(',') + ')';
  }

  const styles = pkg.parts['word/styles.xml'] ? pkg.xml('word/styles.xml') : null;
  const byId = new Map<string, Element>();
  const defaults = new Map<string, string>();
  for (const style of styles ? descendants(styles, 'style') : []) {
    const id = attr(style, 'styleId');
    byId.set(id, style);
    if (['true','1'].includes(attr(style, 'default'))) defaults.set(attr(style, 'type'), id);
  }
  function chain(id: string, type: string) {
    const result: Element[] = [];
    let style = byId.get(id) ?? byId.get(defaults.get(type) ?? '');
    while (style && !result.includes(style) && result.length < 32) {
      result.unshift(style);
      style = byId.get(val(child(style, 'basedOn')));
    }
    return result;
  }
  const defaultProps = (key: string) => styles ? child(first(styles, key + 'Default'), key) : undefined;

  function textStyle(layers: Properties) {
    let css = '';
    const get = (key: string) => prop(layers, key);
    const font = get('rFonts');
    const themeKey = attr(font, 'asciiTheme') || attr(font, 'hAnsiTheme');
    const family = fonts.get(themeKey.slice(0, 5)) || face(attr(font, 'ascii') || attr(font, 'hAnsi') || attr(font, 'eastAsia'));
    if (family) {
      const alternative = family.replace(/ (MT|PS|Std)$/i, '');
      const serif = /times|georgia|cambria|garamond|baskerville|palatino|book antiqua/i.test(family);
      css += `font-family:'${family}',${alternative !== family ? "'"+alternative+"'," : ''}${serif ? "'Times New Roman',serif" : 'Arial,sans-serif'};`;
    }
    const size = num(get('sz'), 'val');
    if (size > 0) css += 'font-size:' + pt(size / 2) + ';';
    const ink = color(get('color'), 'val');
    if (ink) css += 'color:' + ink + ';';
    const highlight = val(get('highlight'));
    if (/^(yellow|red|green|blue|cyan|magenta|black|white|darkBlue|darkRed|darkGreen|darkCyan|darkMagenta|lightGray|darkGray)$/i.test(highlight)) {
      css += 'background-color:' + highlight + ';';
    }
    const shade = color(get('shd'), 'fill');
    if (shade) css += 'background-color:' + shade + ';';
    if (get('caps')) css += 'text-transform:' + (enabled(get('caps')) ? 'uppercase' : 'none') + ';';
    if (enabled(get('smallCaps'))) css += 'font-variant:small-caps;';
    if (get('b')) css += 'font-weight:' + (enabled(get('b')) ? 'bold' : 'normal') + ';';
    if (get('i')) css += 'font-style:' + (enabled(get('i')) ? 'italic' : 'normal') + ';';
    const lines = [enabled(get('u')) && 'underline', enabled(get('strike')) && 'line-through'].filter(Boolean);
    if (lines.length) css += 'text-decoration:' + lines.join(' ') + ';';
    if (enabled(get('vanish'))) css += 'display:none;';
    if (get('spacing')) css += 'letter-spacing:' + pt(num(get('spacing'), 'val') / 20) + ';';
    const shift = num(get('position'), 'val');
    if (shift) css += 'position:relative;top:' + pt(-shift / 2) + ';';
    const vertical = val(get('vertAlign'));
    if (vertical === 'superscript' || vertical === 'subscript') css += 'vertical-align:' + (vertical === 'superscript' ? 'super' : 'sub') + ';font-size:65%;';
    return css;
  }

  function border(line?: Element) {
    if (!enabled(line)) return 'none';
    const kind = val(line);
    const style = /dash/i.test(kind) ? 'dashed' : /dot/i.test(kind) ? 'dotted' : kind === 'double' ? 'double' : 'solid';
    return pt(num(line, 'sz', 4) / 8) + ' ' + style + ' ' + (color(line) || 'currentColor');
  }

  function paragraph(p?: Element) {
    const inherited = chain(val(child(p, 'pStyle')), 'paragraph');
    const layers = [defaultProps('pPr'), ...inherited.map(s => child(s, 'pPr')), p];
    const get = (key: string) => prop(layers, key);
    const spacing = (key: string, fallback = 0) => num(prop(layers, 'spacing', key), key, fallback);
    const indent = (key: string) => num(prop(layers, 'ind', key), key);
    const align = val(get('jc')).replace(/^both$/, 'justify');
    let css = textStyle([defaultProps('rPr'), ...inherited.map(s => child(s, 'rPr'))]);
    if (/^(left|right|center|start|end|justify)$/.test(align)) css += 'text-align:' + align + ';';
    if (enabled(get('bidi'))) css += 'direction:rtl;';
    css += `margin:${pt(spacing('before') / 20)} ${pt((indent('right') || indent('end')) / 20)} ${pt(spacing('after') / 20)} ${pt((indent('left') || indent('start')) / 20)};`;
    const offset = indent('firstLine') - indent('hanging');
    if (offset) css += 'text-indent:' + pt(offset / 20) + ';';
    const line = spacing('line', 240);
    const rule = attr(prop(layers, 'spacing', 'lineRule'), 'lineRule');
    css += 'line-height:' + (rule === 'exact' || rule === 'atLeast' ? pt(line / 20) : 1.16 * line / 240) + ';';
    for (const side of ['top','left','bottom','right']) {
      const line = child(get('pBdr'), side);
      if (line) css += `border-${side}:${border(line)};padding-${side}:${pt(num(line, 'space'))};`;
    }
    if (enabled(get('keepNext'))) css += 'break-after:avoid;';
    if (enabled(get('keepLines'))) css += 'break-inside:avoid;';
    if (enabled(get('pageBreakBefore'))) css += 'break-before:page;';
    if (get('shd')) css += 'background-color:' + (color(get('shd'),'fill') || 'transparent') + ';';
    return css;
  }

  return { chain, textStyle, paragraph, paint, color, border, fonts: embeddedFonts(pkg) };
}

export type WordStyles = ReturnType<typeof wordStyles>;
