import { attr, child, children, num } from './office-package.ts';
import { enabled, prop, pt, val, type WordStyles } from './word-styles.ts';

// Content controls may wrap a row, a cell, or the text inside a cell.
function elements(node: Element, name: string): Element[] {
  return children(node).flatMap(el => {
    if (el.localName === name) return [el];
    if (['sdt','sdtContent','customXml','ins'].includes(el.localName)) return elements(el, name);
    return [];
  });
}

function widthOf(el?: Element) {
  const w = num(el, 'w');
  if (!w) return '';
  return attr(el,'type') === 'pct' ? w / 50 + '%' : pt(w / 20);
}

export function wordTable(table: Element, styles: WordStyles, render: (node: Element) => string) {
  const props = child(table, 'tblPr');
  const inherited = styles.chain(val(child(props, 'tblStyle')), 'table');
  const layers = [...inherited.map(s => child(s, 'tblPr')), props];
  const grid = children(child(table, 'tblGrid'), 'gridCol').map(c => num(c, 'w'));
  const total = grid.reduce((a, b) => a+b, 0);
  let css = 'width:' + (widthOf(prop(layers,'tblW')) || (total ? pt(total/20) : 'auto')) + ';';
  if (attr(prop(layers,'tblLayout'), 'type') === 'fixed') css += 'table-layout:fixed;';
  const align = val(prop(layers, 'jc'));
  if (align === 'center') css += 'margin-inline:auto;';
  else if (align === 'right') css += 'margin-left:auto;';
  else if (prop(layers,'tblInd')) css += 'margin-left:' + pt(num(prop(layers,'tblInd'),'w') / 20) + ';';
  const columns = total ? '<colgroup>' + grid.map(w => `<col style="width:${100*w/total}%">`).join('') + '</colgroup>' : '';
  const margins = layers.map(p => child(p, 'tblCellMar'));
  const borders = layers.map(p => child(p, 'tblBorders'));
  const rows = elements(table,'tr');
  const merges = new Map<number, { span: number }>();
  const output = rows.map((row, ri) => {
    const rowProps = child(row, 'trPr');
    const rowHeight = child(rowProps, 'trHeight');
    const cells = elements(row,'tc');
    let column = 0;
    const parts = cells.map((cell, ci) => {
      const cellProps = child(cell, 'tcPr');
      const colspan = Math.max(1, Math.min(1000, num(child(cellProps, 'gridSpan'), 'val', 1)));
      const start = column;
      column += colspan;
      const merge = child(cellProps, 'vMerge');
      const above = merges.get(start);
      if (merge && val(merge) !== 'restart' && above) {
        above.span++;
        return null;
      }
      const item = { span: 1, colspan, css: '', content: '' };
      if (merge) merges.set(start, item);
      else merges.delete(start);
      const padding = [...margins, child(cellProps, 'tcMar')];
      const edges = child(cellProps, 'tcBorders');
      const rule = [
        ['top', ri ? 'insideH' : 'top'],
        ['bottom', ri < rows.length - 1 ? 'insideH' : 'bottom'],
        ['left', ci ? 'insideV' : 'left'],
        ['right', ci < cells.length - 1 ? 'insideV' : 'right'],
      ];
      for (const [side, key] of rule) {
        const pad = prop(padding, side);
        const stroke = child(edges,side) ?? prop(borders, key);
        if (pad) item.css += 'padding-' + side + ':' + pt(num(pad, 'w')/20) + ';';
        if (stroke) item.css += 'border-' + side + ':' + styles.border(stroke) + ';';
      }
      if (!total) {
        const width = widthOf(child(cellProps,'tcW'));
        if (width) item.css += 'width:' + width + ';';
      }
      const bg = styles.color(child(cellProps, 'shd'), 'fill');
      if (bg) item.css += 'background-color:' + bg + ';';
      const align = val(child(cellProps,'vAlign'));
      if (align === 'center' || align === 'bottom') item.css += 'vertical-align:' + (align === 'center' ? 'middle' : 'bottom') + ';';
      item.content = children(cell).filter(e => e.localName !== 'tcPr').map(render).join('');
      if (rowHeight) {
        const size = attr(rowHeight, 'hRule') === 'exact' ? 'height' : 'min-height';
        item.content = `<div style="${size}:${pt(num(rowHeight,'val')/20)}">${item.content}</div>`;
      }
      return item;
    });
    return { avoid: enabled(child(rowProps, 'cantSplit')), parts };
  });
  const html = output.map(row => {
    const cells = row.parts.map(item => item
      ? `<td style="${item.css}" colspan="${item.colspan}" rowspan="${item.span}">${item.content}</td>` : '').join('');
    return `<tr${row.avoid ? ' style="break-inside:avoid"' : ''}>${cells}</tr>`;
  });
  return `<table style="${css}">${columns}<tbody>${html.join('')}</tbody></table>`;
}
