export interface PdfPlan {
  mode: 'single' | 'multi';
  widthPt: number;
  heightPt: number;
  pageHeightPx: number;
  count: number;
}
export type PdfExportErrorCode = 'invalid-size' | 'page-limit';
export class PdfExportError extends Error {
  readonly code: PdfExportErrorCode;
  constructor(message: string, code: PdfExportErrorCode) {
    super(message);
    this.name = 'PdfExportError';
    this.code = code;
  }
}
const A4_W = 595.28;
const A4_H = 841.89;
const MAX_SINGLE_H = 14000;
const MAX_PAGES = 160;

export function planPdfExport(
  width: number,
  height: number,
  requested: 'single' | 'multi',
  ppi = 0
): PdfPlan {
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new PdfExportError('画布尺寸无效，无法导出 PDF', 'invalid-size');
  }
  if (!Number.isFinite(ppi) || ppi < 0)
    throw new PdfExportError('PDF PPI 无效', 'invalid-size');
  const widthPt = ppi ? (width * 72) / ppi : A4_W;
  const scaledHeight = (height / width) * widthPt;
  if (
    requested === 'single' &&
    scaledHeight <= MAX_SINGLE_H &&
    widthPt <= MAX_SINGLE_H
  ) {
    return {
      mode: 'single',
      widthPt,
      heightPt: scaledHeight,
      pageHeightPx: height,
      count: 1,
    };
  }
  const pageHeightPx = Math.max(1, Math.floor((width * A4_H) / A4_W));
  const count = Math.ceil(height / pageHeightPx);
  if (count > MAX_PAGES) {
    throw new PdfExportError(
      `PDF 需要 ${count} 页，超出导出上限；请使用分段导出。`,
      'page-limit'
    );
  }
  return { mode: 'multi', widthPt: A4_W, heightPt: A4_H, pageHeightPx, count };
}
