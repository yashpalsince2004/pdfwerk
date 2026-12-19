export type NupPaper = 'a4' | 'letter' | 'legal';
export type NupOrientation = 'portrait' | 'landscape';
export type NupFillOrder = 'across' | 'down';

export type NupOptions = {
  perSheet?: number;
  cols?: number;
  rows?: number;
  paper?: NupPaper;
  orientation?: NupOrientation;
  fillOrder?: NupFillOrder;
  margin?: number;
  gap?: number;
  border?: boolean;
};

export type ResolvedNupLayout = {
  cols: number;
  rows: number;
  perSheet: number;
  paper: NupPaper;
  paperLabel: string;
  orientation: NupOrientation;
  fillOrder: NupFillOrder;
  sheetW: number;
  sheetH: number;
  margin: number;
  gap: number;
  cellW: number;
  cellH: number;
  border: boolean;
};

export const NUP_PAPERS: Record<NupPaper, { label: string; size: [number, number] }> = {
  a4: { label: 'A4', size: [595.28, 841.89] },
  letter: { label: 'Letter', size: [612, 792] },
  legal: { label: 'Legal', size: [612, 1008] },
};

const PRESET_GRIDS: Record<number, [number, number]> = {
  2: [2, 1],
  4: [2, 2],
  6: [3, 2],
  9: [3, 3],
  16: [4, 4],
};

/** Resolve and validate N-up sheet geometry, grid dimensions, fill order, and spacing. */
export function resolveNupLayout(options: NupOptions = {}): ResolvedNupLayout {
  const paper = options.paper ?? 'a4';
  const paperSpec = NUP_PAPERS[paper];
  if (!paperSpec) throw Error('pages');
  if (options.orientation && options.orientation !== 'portrait' && options.orientation !== 'landscape') {
    throw Error('pages');
  }

  let cols: number;
  let rows: number;
  if (options.cols !== undefined || options.rows !== undefined) {
    cols = Number(options.cols);
    rows = Number(options.rows);
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1 || cols > 8 || rows > 8) {
      throw Error('pages');
    }
  } else {
    const preset = options.perSheet ?? 2;
    const base = PRESET_GRIDS[preset];
    if (!base) throw Error('pages');
    const [bw, bh] = base;
    // Flip non-square preset grids (2-up, 6-up) to match explicit sheet orientation.
    if (options.orientation === 'portrait' && bw > bh) [cols, rows] = [bh, bw];
    else if (options.orientation === 'landscape' && bh > bw) [cols, rows] = [bh, bw];
    else [cols, rows] = [bw, bh];
  }

  const orientation: NupOrientation =
    options.orientation ?? (cols > rows ? 'landscape' : 'portrait');
  const [pw, ph] = paperSpec.size;
  const [sheetW, sheetH] = orientation === 'landscape' ? [ph, pw] : [pw, ph];

  const fillOrder = options.fillOrder ?? 'across';
  if (fillOrder !== 'across' && fillOrder !== 'down') throw Error('pages');

  const margin = options.margin ?? 18;
  const gap = options.gap ?? 10;
  if (!Number.isFinite(margin) || !Number.isFinite(gap) || margin < 0 || gap < 0) {
    throw Error('nupMargin');
  }
  const cellW = (sheetW - margin * 2 - gap * (cols - 1)) / cols;
  const cellH = (sheetH - margin * 2 - gap * (rows - 1)) / rows;
  if (cellW <= 1 || cellH <= 1) throw Error('nupMargin');

  return {
    cols,
    rows,
    perSheet: cols * rows,
    paper,
    paperLabel: paperSpec.label,
    orientation,
    fillOrder,
    sheetW,
    sheetH,
    margin,
    gap,
    cellW,
    cellH,
    border: Boolean(options.border),
  };
}

/** Return [col, row] coordinates for a sequential slot index in the grid. */
export function nupSlotCoord(slot: number, cols: number, rows: number, fillOrder: NupFillOrder) {
  return fillOrder === 'down'
    ? ([Math.floor(slot / rows), slot % rows] as const)
    : ([slot % cols, Math.floor(slot / cols)] as const);
}

/** Inverse of nupSlotCoord for rendering visual grid cells in row-major CSS Grid order. */
export function nupCellSlot(
  col: number,
  row: number,
  cols: number,
  rows: number,
  fillOrder: NupFillOrder,
) {
  return fillOrder === 'down' ? col * rows + row : row * cols + col;
}
