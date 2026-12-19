export const WATERMARK_FONTS = {
  arial: { label: 'Arial', css: 'Arial, Helvetica, sans-serif', standard: 'helvetica' },
  impact: { label: 'Impact', css: 'Impact, "Arial Black", Haettenschweiler, sans-serif', standard: null },
  'arial-unicode': {
    label: 'Arial unicode ms',
    css: '"Arial Unicode MS", Arial, sans-serif',
    standard: null,
  },
  verdana: { label: 'Verdana', css: 'Verdana, Geneva, sans-serif', standard: null },
  courier: { label: 'Courier', css: '"Courier New", Courier, monospace', standard: 'courier' },
  comic: { label: 'Comic', css: '"Comic Sans MS", "Chalkboard SE", cursive', standard: null },
  times: { label: 'Times new roman', css: '"Times New Roman", Times, serif', standard: 'times' },
  'lohit-marathi': {
    label: 'Lohit marathi',
    css: '"Lohit Marathi", "Kohinoor Devanagari", "Noto Sans Devanagari", sans-serif',
    standard: null,
  },
  'lohit-devanagari': {
    label: 'Lohit devanagari',
    css: '"Lohit Devanagari", "Kohinoor Devanagari", "Noto Sans Devanagari", sans-serif',
    standard: null,
  },
} as const;

export type WatermarkFont = keyof typeof WATERMARK_FONTS;

export function resolveWatermarkFont(font?: string) {
  if (font === 'helvetica') return WATERMARK_FONTS.arial;
  return WATERMARK_FONTS[(font as WatermarkFont) ?? 'arial'] ?? WATERMARK_FONTS.arial;
}
