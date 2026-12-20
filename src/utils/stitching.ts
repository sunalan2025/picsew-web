/**
 * Image seam matcher (vertical or horizontal).
 *
 * Match downsampled edge bands; reject ambiguous low-texture content rather than
 * silently deleting incorrect rows. Samples are centred on the cross axis so
 * UI bars/side gutters have less influence than the scrolling article itself.
 */
import { getCropRect } from './imageState.ts';

export function loadImage(src: string, signal?: AbortSignal): Promise<HTMLImageElement> {
  if (signal?.aborted)
    return Promise.reject(new DOMException('操作已取消', 'AbortError'));
  return new Promise((resolve, reject) => {
    const img = new Image();
    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      cleanup();
      img.src = '';
      reject(new DOMException('操作已取消', 'AbortError'));
    };
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      cleanup();
      resolve(img);
    };
    img.onerror = () => {
      cleanup();
      reject(new Error('图片读取失败'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    img.src = src;
  });
}

export type StitchAxis = 'vertical' | 'horizontal';
export type MatchConfidence = 'high' | 'medium' | 'low';

export interface OverlapMatch {
  overlap: number;
  confidence: MatchConfidence;
  error: number;
  /** Indicates a repeated pattern, a blank background, or a poor match. */
  uncertain: boolean;
  /** Best candidate even when ambiguity prevented automatic acceptance. */
  suggestedOverlap?: number;
}

let cachedCanvasA: HTMLCanvasElement | null = null;
let cachedCanvasB: HTMLCanvasElement | null = null;

import {
  analyzeOverlapSamples,
  combineOverlapMatches,
  type OverlapSampleOptions,
} from './overlapSamples.ts';
import {
  phaseCorrelate,
  resizeGrayArea,
  type PhaseCorrelationResult,
} from './phaseCorrelation.ts';
import {
  unknownShift,
  type CrossAxisShiftEstimate,
} from './crossAxisAlignment.ts';

export { analyzeOverlapSamples, combineOverlapMatches } from './overlapSamples.ts';
/** Compatibility API used by the pre-existing UI and unit tests. */
export function findBestOverlapFromSamples(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  sampleSpan: number,
  maxOverlap: number,
  axis: StitchAxis
): number {
  return analyzeOverlapSamples(a, b, sampleSpan, maxOverlap, axis).overlap;
}

interface OverlapVariant {
  crossMargin: number;
  sampleSpan: number;
  smoothing: boolean;
  options: OverlapSampleOptions;
}

interface OverlapSample {
  a: Uint8ClampedArray;
  b: Uint8ClampedArray;
  span: number;
  max: number;
  axis: StitchAxis;
  scale: number;
  options: OverlapSampleOptions;
}

// One broad smoothed view preserves the historical matcher behaviour. Two
// native-pixel central views expose text detail that the broad view loses.
const OVERLAP_VARIANTS: OverlapVariant[] = [
  {
    crossMargin: 0.1,
    sampleSpan: 96,
    smoothing: true,
    options: { trim: 0.12, orthStep: 2 },
  },
  {
    crossMargin: 0.25,
    sampleSpan: 192,
    smoothing: false,
    options: { rowStart: 0.12, rowEnd: 0.88, trim: 0.2, orthStep: 4 },
  },
  {
    crossMargin: 0.15,
    sampleSpan: 192,
    smoothing: false,
    options: { rowStart: 0.05, rowEnd: 0.95, trim: 0.2, orthStep: 4 },
  },
];

function sampleOverlapVariant(
  img1: CanvasImageSource,
  img2: CanvasImageSource,
  maxOverlapRatio: number,
  axis: StitchAxis,
  variant: OverlapVariant
): OverlapSample | null {
  const dimensions = (source: CanvasImageSource) => {
    const image = source as HTMLImageElement;
    const canvas = source as HTMLCanvasElement;
    return {
      width: image.naturalWidth || canvas.width || 0,
      height: image.naturalHeight || canvas.height || 0,
    };
  };
  const first = dimensions(img1);
  const second = dimensions(img2);
  const isVertical = axis === 'vertical';
  const alongA = isVertical ? first.height : first.width;
  const alongB = isVertical ? second.height : second.width;
  const acrossA = isVertical ? first.width : first.height;
  const acrossB = isVertical ? second.width : second.height;
  if (!alongA || !alongB || acrossA < 8 || acrossB < 8) return null;
  const maxOverlap = Math.min(
    3600,
    Math.floor(((alongA * acrossB) / acrossA) * 0.97),
    Math.floor(alongB * 0.97),
    Math.floor(Math.min((alongA * acrossB) / acrossA, alongB) * maxOverlapRatio)
  );
  if (maxOverlap < 40) return null;
  const crossA = Math.max(
    1,
    Math.floor(acrossA * (1 - 2 * variant.crossMargin))
  );
  const crossB = Math.max(
    1,
    Math.floor(acrossB * (1 - 2 * variant.crossMargin))
  );
  const sampleSpan = Math.min(variant.sampleSpan, crossA, crossB);
  const axisPixels = maxOverlap;
  if (!cachedCanvasA) cachedCanvasA = document.createElement('canvas');
  if (!cachedCanvasB) cachedCanvasB = document.createElement('canvas');
  const a = cachedCanvasA;
  const b = cachedCanvasB;
  const width = isVertical ? sampleSpan : axisPixels;
  const height = isVertical ? axisPixels : sampleSpan;
  for (const canvas of [a, b]) {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
  }
  const ctxA = a.getContext('2d', { willReadFrequently: true });
  const ctxB = b.getContext('2d', { willReadFrequently: true });
  if (!ctxA || !ctxB) return null;
  ctxA.clearRect(0, 0, width, height);
  ctxB.clearRect(0, 0, width, height);
  ctxA.imageSmoothingEnabled = variant.smoothing;
  ctxB.imageSmoothingEnabled = variant.smoothing;
  if (isVertical) {
    ctxA.drawImage(
      img1,
      (acrossA - crossA) / 2,
      alongA - (maxOverlap * acrossA) / acrossB,
      crossA,
      (maxOverlap * acrossA) / acrossB,
      0,
      0,
      width,
      height
    );
    ctxB.drawImage(
      img2,
      (acrossB - crossB) / 2,
      0,
      crossB,
      maxOverlap,
      0,
      0,
      width,
      height
    );
  } else {
    ctxA.drawImage(
      img1,
      alongA - (maxOverlap * acrossA) / acrossB,
      (acrossA - crossA) / 2,
      (maxOverlap * acrossA) / acrossB,
      crossA,
      0,
      0,
      width,
      height
    );
    ctxB.drawImage(
      img2,
      0,
      (acrossB - crossB) / 2,
      maxOverlap,
      crossB,
      0,
      0,
      width,
      height
    );
  }
  return {
    a: ctxA.getImageData(0, 0, width, height).data,
    b: ctxB.getImageData(0, 0, width, height).data,
    span: sampleSpan,
    max: axisPixels,
    axis,
    scale: 1,
    options: {
      ...variant.options,
      orthStep: Math.max(1, Math.floor(sampleSpan / 48)),
    },
  };
}

function sampleOverlapVariants(
  img1: CanvasImageSource,
  img2: CanvasImageSource,
  maxOverlapRatio: number,
  axis: StitchAxis
): OverlapSample[] {
  return OVERLAP_VARIANTS.map((variant) =>
    sampleOverlapVariant(img1, img2, maxOverlapRatio, axis, variant)
  ).filter((sample): sample is OverlapSample => sample !== null);
}

function analyzeOverlapSample(sample: OverlapSample): OverlapMatch {
  return analyzeOverlapSamples(
    sample.a,
    sample.b,
    sample.span,
    sample.max,
    sample.axis,
    sample.scale,
    sample.options
  );
}

const PHASE_SIZE = 256;
const CROSS_PHASE_WIDTH = 512;
const CROSS_PHASE_HEIGHT = 256;
let phaseCanvasA: HTMLCanvasElement | null = null;
let phaseCanvasB: HTMLCanvasElement | null = null;
let crossCanvasA: HTMLCanvasElement | null = null;
let crossCanvasB: HTMLCanvasElement | null = null;

function imageDimensions(source: CanvasImageSource) {
  const image = source as HTMLImageElement;
  const canvas = source as HTMLCanvasElement;
  return {
    width: image.naturalWidth || canvas.width || 0,
    height: image.naturalHeight || canvas.height || 0,
  };
}

function phaseGrayWindow(
  source: CanvasImageSource,
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
  width: number,
  height: number,
  targetWidth = PHASE_SIZE,
  targetHeight = PHASE_SIZE
): Float32Array | null {
  if (width < 8 || height < 8) return null;
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.imageSmoothingEnabled = false;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, x, y, width, height, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  return resizeGrayArea(
    pixels,
    canvas.width,
    canvas.height,
    targetWidth,
    targetHeight
  );
}

/**
 * Recover a globally consistent translation when local row matching is
 * ambiguous. This is deliberately a fallback: ordinary seams keep the cheaper
 * three-view matcher, while repeated chat/document layouts get a second,
 * independent opinion based on the complete 2D structure.
 */
export function detectOverlapByPhase(
  img1: CanvasImageSource,
  img2: CanvasImageSource,
  maxOverlapRatio = 1,
  axis: StitchAxis = 'vertical'
): OverlapMatch {
  const first = imageDimensions(img1);
  const second = imageDimensions(img2);
  const vertical = axis === 'vertical';
  const alongA = vertical ? first.height : first.width;
  const alongB = vertical ? second.height : second.width;
  const acrossA = vertical ? first.width : first.height;
  const acrossB = vertical ? second.width : second.height;
  if (
    alongA < PHASE_SIZE ||
    alongB < PHASE_SIZE ||
    acrossA < 8 ||
    acrossB < 8 ||
    !Number.isFinite(maxOverlapRatio) ||
    maxOverlapRatio <= 0
  )
    return noMatch();
  const maxOverlap = Math.min(
    3600,
    Math.floor(((alongA * acrossB) / acrossA) * 0.97),
    Math.floor(alongB * 0.97),
    Math.floor(Math.min((alongA * acrossB) / acrossA, alongB) * maxOverlapRatio)
  );
  if (maxOverlap < 40) return noMatch();
  if (!phaseCanvasA) phaseCanvasA = document.createElement('canvas');
  if (!phaseCanvasB) phaseCanvasB = document.createElement('canvas');
  const sampleAcrossA = acrossA;
  const sampleAcrossB = acrossB;
  const acrossScale = acrossA / acrossB;
  const alongScale = alongA / alongB;
  // Different crop extents are common even when every screenshot has the same
  // pixel scale. Only treat the dimension ratio as resolution scaling when both
  // axes agree; otherwise a slightly wider screenshot shifts the phase peak.
  const resolutionScaling =
    (acrossScale > 1.05 && alongScale > 1.05) ||
    (acrossScale < 0.95 && alongScale < 0.95);
  const sourceScale = resolutionScaling ? acrossScale : 1;
  const normalizedAlongA = Math.floor(alongA * sourceScale);
  const shortest = Math.min(normalizedAlongA, alongB);
  const windows =
    shortest >= 2200
      ? [1600, 1800, 2000]
      : [...new Set([0.55, 0.7, 0.85].map((ratio) => Math.floor(shortest * ratio)))]
          .filter((size) => size >= PHASE_SIZE && size <= shortest)
          .sort((a, b) => a - b);
  if (windows.length < 2) return noMatch();

  const estimates: { overlap: number; response: number }[] = [];
  for (const window of windows) {
    const sizeB = Math.min(window, alongB, normalizedAlongA);
    const sizeA = Math.floor(sizeB * sourceScale);
    if (sizeA < PHASE_SIZE || sizeB < PHASE_SIZE) continue;
    let a: Float32Array | null = null;
    let b: Float32Array | null = null;
    if (vertical) {
      a = phaseGrayWindow(
        img1,
        phaseCanvasA,
        0,
        alongA - sizeA,
        sampleAcrossA,
        sizeA
      );
      b = phaseGrayWindow(
        img2,
        phaseCanvasB,
        0,
        0,
        sampleAcrossB,
        sizeB
      );
    } else {
      a = phaseGrayWindow(
        img1,
        phaseCanvasA,
        alongA - sizeA,
        0,
        sizeA,
        sampleAcrossA
      );
      b = phaseGrayWindow(
        img2,
        phaseCanvasB,
        0,
        0,
        sizeB,
        sampleAcrossB
      );
    }
    if (!a || !b) continue;
    const phase = phaseCorrelate(a, b, PHASE_SIZE, PHASE_SIZE);
    const shift = vertical ? phase.shiftY : phase.shiftX;
    const overlap = sizeB + (shift * sizeB) / PHASE_SIZE;
    if (
      Number.isFinite(overlap) &&
      overlap >= 40 &&
      overlap <= maxOverlap &&
      phase.response >= 2
    )
      estimates.push({ overlap, response: phase.response });
  }
  if (estimates.length < 2) return noMatch();

  const clusters: { overlap: number; response: number; count: number }[] = [];
  for (const estimate of [...estimates].sort((a, b) => a.overlap - b.overlap)) {
    const cluster = clusters.find(
      (item) =>
        Math.abs(item.overlap - estimate.overlap) <=
        Math.max(6, item.overlap * 0.012)
    );
    if (cluster) {
      cluster.overlap =
        (cluster.overlap * cluster.count + estimate.overlap) /
        (cluster.count + 1);
      cluster.response =
        (cluster.response * cluster.count + estimate.response) /
        (cluster.count + 1);
      cluster.count++;
    } else {
      clusters.push({ ...estimate, count: 1 });
    }
  }
  clusters.sort(
    (a, b) => b.count - a.count || b.response - a.response
  );
  const best = clusters[0];
  if (!best || best.count < 2) return noMatch();
  return {
    overlap: Math.round(best.overlap),
    confidence:
      best.count >= 3 && best.response >= 5 ? 'high' : 'medium',
    error: Math.round(255 / (1 + best.response)),
    uncertain: false,
  };
}

interface CrossAxisRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface CrossAxisGeometry {
  vertical: boolean;
  acrossB: number;
  acrossScale: number;
  sampleAcrossB: number;
  windows: { a: CrossAxisRect; b: CrossAxisRect }[];
}

function crossAxisGeometry(
  img1: CanvasImageSource,
  img2: CanvasImageSource,
  overlap: number,
  axis: StitchAxis,
  sourceSizeA?: { width: number; height: number },
  sourceSizeB?: { width: number; height: number }
): CrossAxisGeometry | null {
  const first = imageDimensions(img1);
  const second = imageDimensions(img2);
  const sourceFirst = sourceSizeA ?? first;
  const sourceSecond = sourceSizeB ?? second;
  const vertical = axis === 'vertical';
  const alongA = vertical ? first.height : first.width;
  const alongB = vertical ? second.height : second.width;
  const acrossA = vertical ? first.width : first.height;
  const acrossB = vertical ? second.width : second.height;
  const sourceAcrossScale =
    (vertical ? sourceFirst.width : sourceFirst.height) /
    (vertical ? sourceSecond.width : sourceSecond.height);
  const sourceAlongScale =
    (vertical ? sourceFirst.height : sourceFirst.width) /
    (vertical ? sourceSecond.height : sourceSecond.width);
  const actualOverlap = Math.floor(Math.min(overlap, alongB));
  if (
    !Number.isFinite(actualOverlap) ||
    !Number.isFinite(sourceAlongScale) ||
    !Number.isFinite(sourceAcrossScale) ||
    sourceAlongScale <= 0 ||
    sourceAcrossScale <= 0 ||
    actualOverlap < 128 ||
    acrossA < 256 ||
    acrossB < 256
  )
    return null;

  // Preserve native-pixel windows for ordinary screenshots: their dimensions
  // often differ because of cropping, not because the camera resolution changed.
  const resolutionScaling =
    (sourceAcrossScale > 1.05 && sourceAlongScale > 1.05) ||
    (sourceAcrossScale < 0.95 && sourceAlongScale < 0.95);
  const alongScale = resolutionScaling ? sourceAlongScale : 1;
  const acrossScale = resolutionScaling ? sourceAcrossScale : 1;
  const overlapA = Math.floor(actualOverlap * alongScale);
  const commonAcross = Math.min(acrossA, acrossB);
  const marginB = Math.floor((resolutionScaling ? acrossB : commonAcross) * 0.04);
  const marginA = resolutionScaling ? Math.floor(marginB * acrossScale) : marginB;
  const sampleAcrossB = resolutionScaling
    ? acrossB - marginB * 2
    : Math.min(acrossA, acrossB) - marginB * 2;
  const sampleAcrossA = resolutionScaling
    ? Math.floor(sampleAcrossB * acrossScale)
    : sampleAcrossB;
  if (
    sampleAcrossA < 192 ||
    sampleAcrossB < 192 ||
    overlapA < 128 ||
    overlapA > alongA ||
    marginA + sampleAcrossA > acrossA ||
    marginB + sampleAcrossB > acrossB
  )
    return null;
  const bandB = Math.min(actualOverlap, 1600);
  const bandA = Math.floor(bandB * alongScale);
  const starts =
    actualOverlap > bandB
      ? [...new Set([0, Math.floor((actualOverlap - bandB) / 2), actualOverlap - bandB])]
      : [0];
  const windows = starts.map((start) => {
    const startA = Math.floor(start * alongScale);
    return vertical
      ? {
          a: {
            x: marginA,
            y: alongA - overlapA + startA,
            width: sampleAcrossA,
            height: bandA,
          },
          b: {
            x: marginB,
            y: start,
            width: sampleAcrossB,
            height: bandB,
          },
        }
      : {
          a: {
            x: alongA - overlapA + startA,
            y: marginA,
            width: bandA,
            height: sampleAcrossA,
          },
          b: {
            x: start,
            y: marginB,
            width: bandB,
            height: sampleAcrossB,
          },
        };
  });
  return { vertical, acrossB, acrossScale, sampleAcrossB, windows };
}

function summarizeCrossAxis(
  estimates: { shift: number; response: number }[],
  geometry: CrossAxisGeometry,
  sourceOffsetA: number,
  sourceOffsetB: number
): CrossAxisShiftEstimate {
  if (!estimates.length) return unknownShift;

  const clusters: { shift: number; response: number; count: number }[] = [];
  const tolerance = Math.max(2, geometry.acrossB * 0.002);
  for (const estimate of [...estimates].sort((a, b) => a.shift - b.shift)) {
    const cluster = clusters.find(
      (item) => Math.abs(item.shift - estimate.shift) <= tolerance
    );
    if (cluster) {
      cluster.shift =
        (cluster.shift * cluster.count + estimate.shift) / (cluster.count + 1);
      cluster.response =
        (cluster.response * cluster.count + estimate.response) /
        (cluster.count + 1);
      cluster.count++;
    } else clusters.push({ ...estimate, count: 1 });
  }
  clusters.sort((a, b) => b.count - a.count || b.response - a.response);
  const best = clusters[0];
  if (!best || (geometry.windows.length > 1 && best.count < 2))
    return unknownShift;
  return {
    shift:
      best.shift +
      sourceOffsetB -
      sourceOffsetA / geometry.acrossScale,
    confidence: best.response >= 30 ? 'high' : 'medium',
    response: best.response,
  };
}

/**
 * Estimate the cross-axis content translation inside an already known overlap.
 * The same source-space window origin is used for both images, so the result is
 * an absolute source-pixel translation rather than a centre-relative offset.
 */
export function detectCrossAxisShift(
  img1: CanvasImageSource,
  img2: CanvasImageSource,
  overlap: number,
  axis: StitchAxis = 'vertical',
  sourceOffsetA = 0,
  sourceOffsetB = 0,
  sourceSizeA?: { width: number; height: number },
  sourceSizeB?: { width: number; height: number }
): CrossAxisShiftEstimate {
  const geometry = crossAxisGeometry(
    img1,
    img2,
    overlap,
    axis,
    sourceSizeA,
    sourceSizeB
  );
  if (!geometry) return unknownShift;
  if (!crossCanvasA) crossCanvasA = document.createElement('canvas');
  if (!crossCanvasB) crossCanvasB = document.createElement('canvas');

  const estimates: { shift: number; response: number }[] = [];
  for (const window of geometry.windows) {
    const a = phaseGrayWindow(
      img1,
      crossCanvasA,
      window.a.x,
      window.a.y,
      window.a.width,
      window.a.height,
      CROSS_PHASE_WIDTH,
      CROSS_PHASE_HEIGHT
    );
    const b = phaseGrayWindow(
      img2,
      crossCanvasB,
      window.b.x,
      window.b.y,
      window.b.width,
      window.b.height,
      CROSS_PHASE_WIDTH,
      CROSS_PHASE_HEIGHT
    );
    if (!a || !b) continue;
    const phase = phaseCorrelate(
      a,
      b,
      CROSS_PHASE_WIDTH,
      CROSS_PHASE_HEIGHT
    );
    const shift = geometry.vertical
      ? (phase.shiftX * geometry.sampleAcrossB) / CROSS_PHASE_WIDTH
      : (phase.shiftY * geometry.sampleAcrossB) / CROSS_PHASE_HEIGHT;
    if (
      Number.isFinite(shift) &&
      Math.abs(shift) <= geometry.acrossB * 0.25 &&
      phase.response >= 8
    )
      estimates.push({ shift, response: phase.response });
  }
  return summarizeCrossAxis(estimates, geometry, sourceOffsetA, sourceOffsetB);
}

function crossAxisPhaseInWorker(
  worker: Worker,
  first: ImageBitmap,
  second: ImageBitmap,
  signal: AbortSignal | undefined,
  timeoutMs: number
): Promise<PhaseCorrelationResult> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      worker.onmessage = null;
      worker.onerror = null;
    };
    const finish = (callback: () => void) => {
      cleanup();
      callback();
    };
    const onAbort = () =>
      finish(() => reject(new DOMException('操作已取消', 'AbortError')));
    const timer = setTimeout(() => {
      finish(() => reject(new Error('横向对齐超时，请手动精调')));
    }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (
      event: MessageEvent<{ result: PhaseCorrelationResult } | { error: true }>
    ) => {
      const data = event.data;
      if ('result' in data) {
        finish(() => resolve(data.result));
        return;
      }
      finish(() => reject(new Error('横向对齐失败')));
    };
    worker.onerror = () => {
      finish(() => reject(new Error('横向对齐失败')));
    };
    if (signal?.aborted) {
      first.close();
      second.close();
      onAbort();
      return;
    }
    try {
      worker.postMessage(
        {
          first,
          second,
          width: CROSS_PHASE_WIDTH,
          height: CROSS_PHASE_HEIGHT,
        },
        [first, second]
      );
    } catch {
      first.close();
      second.close();
      finish(() => reject(new Error('横向对齐失败')));
    }
  });
}

/** Keep native-pixel crop readback and phase estimation off the UI thread. */
export async function detectCrossAxisShiftAsync(
  img1: CanvasImageSource,
  img2: CanvasImageSource,
  overlap: number,
  axis: StitchAxis = 'vertical',
  sourceOffsetA = 0,
  sourceOffsetB = 0,
  sourceSizeA?: { width: number; height: number },
  sourceSizeB?: { width: number; height: number },
  signal?: AbortSignal
): Promise<CrossAxisShiftEstimate> {
  if (signal?.aborted)
    throw new DOMException('操作已取消', 'AbortError');
  const geometry = crossAxisGeometry(
    img1,
    img2,
    overlap,
    axis,
    sourceSizeA,
    sourceSizeB
  );
  if (!geometry) return unknownShift;
  if (typeof Worker === 'undefined' || typeof createImageBitmap === 'undefined')
    return unknownShift;

  let worker: Worker;
  try {
    worker = new Worker(new URL('./crossAxisWorker.ts', import.meta.url), {
      type: 'module',
    });
  } catch {
    return unknownShift;
  }
  const deadline = Date.now() + 20000;
  try {
    const estimates: { shift: number; response: number }[] = [];
    for (const window of geometry.windows) {
      if (signal?.aborted)
        throw new DOMException('操作已取消', 'AbortError');
      const first = await createImageBitmap(
        img1,
        window.a.x,
        window.a.y,
        window.a.width,
        window.a.height
      );
      if (signal?.aborted) {
        first.close();
        throw new DOMException('操作已取消', 'AbortError');
      }
      let second: ImageBitmap;
      try {
        second = await createImageBitmap(
          img2,
          window.b.x,
          window.b.y,
          window.b.width,
          window.b.height
        );
      } catch (error) {
        first.close();
        throw error;
      }
      if (signal?.aborted) {
        first.close();
        second.close();
        throw new DOMException('操作已取消', 'AbortError');
      }
      const phase = await crossAxisPhaseInWorker(
        worker,
        first,
        second,
        signal,
        Math.max(1, deadline - Date.now())
      );
      const shift = geometry.vertical
        ? (phase.shiftX * geometry.sampleAcrossB) / CROSS_PHASE_WIDTH
        : (phase.shiftY * geometry.sampleAcrossB) / CROSS_PHASE_HEIGHT;
      if (
        Number.isFinite(shift) &&
        Math.abs(shift) <= geometry.acrossB * 0.25 &&
        phase.response >= 8
      )
        estimates.push({ shift, response: phase.response });
    }
    return summarizeCrossAxis(estimates, geometry, sourceOffsetA, sourceOffsetB);
  } catch (error) {
    if (signal?.aborted) throw error;
    return unknownShift;
  } finally {
    worker.terminate();
  }
}

function withPhaseFallback(
  match: OverlapMatch,
  img1: CanvasImageSource,
  img2: CanvasImageSource,
  maxOverlapRatio: number,
  axis: StitchAxis
): OverlapMatch {
  if (!match.uncertain && match.overlap > 0) return match;
  const phase = detectOverlapByPhase(img1, img2, maxOverlapRatio, axis);
  return phase.uncertain ? match : phase;
}

export function detectOverlapVariantMatches(
  img1: CanvasImageSource,
  img2: CanvasImageSource,
  maxOverlapRatio = 1,
  axis: StitchAxis = 'vertical'
): OverlapMatch[] {
  return sampleOverlapVariants(img1, img2, maxOverlapRatio, axis).map(
    analyzeOverlapSample
  );
}

const noMatch = (): OverlapMatch => ({
  overlap: 0,
  confidence: 'low',
  error: 255,
  uncertain: true,
});
export function detectOverlapDetailed(
  img1: CanvasImageSource,
  img2: CanvasImageSource,
  maxOverlapRatio = 1,
  axis: StitchAxis = 'vertical'
): OverlapMatch {
  const samples = sampleOverlapVariants(img1, img2, maxOverlapRatio, axis);
  const match = samples.length
    ? combineOverlapMatches(samples.map(analyzeOverlapSample))
    : noMatch();
  return withPhaseFallback(match, img1, img2, maxOverlapRatio, axis);
}
/** Keep expensive candidate searches off the interaction thread. */
export async function detectOverlapAsync(
  img1: CanvasImageSource,
  img2: CanvasImageSource,
  maxOverlapRatio = 1,
  axis: StitchAxis = 'vertical',
  signal?: AbortSignal
): Promise<OverlapMatch> {
  if (signal?.aborted)
    throw new DOMException('操作已取消', 'AbortError');
  const samples = sampleOverlapVariants(img1, img2, maxOverlapRatio, axis);
  if (!samples.length) return noMatch();
  if (typeof Worker === 'undefined') {
    if (signal?.aborted)
      throw new DOMException('操作已取消', 'AbortError');
    const match = combineOverlapMatches(samples.map(analyzeOverlapSample));
    return withPhaseFallback(match, img1, img2, maxOverlapRatio, axis);
  }
  const worker = new Worker(new URL('./stitchWorker.ts', import.meta.url), {
    type: 'module',
  });
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      worker.onmessage = null;
      worker.onerror = null;
    };
    const finish = (callback: () => void) => {
      cleanup();
      worker.terminate();
      callback();
    };
    const onAbort = () =>
      finish(() => reject(new DOMException('操作已取消', 'AbortError')));
    const timer = setTimeout(() => {
      finish(() => reject(new Error('接缝匹配超时，请手动精调')));
    }, 20000);
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (event) => {
      if (signal?.aborted) {
        onAbort();
        return;
      }
      finish(() =>
        resolve(
          withPhaseFallback(event.data, img1, img2, maxOverlapRatio, axis)
        )
      );
    };
    worker.onerror = () => {
      finish(() => reject(new Error('接缝匹配失败')));
    };
    worker.postMessage(
      { samples },
      samples.flatMap((sample) => [sample.a.buffer, sample.b.buffer])
    );
  });
}

export function detectOverlap(
  img1: CanvasImageSource,
  img2: CanvasImageSource,
  maxOverlapRatio = 1,
  axis: StitchAxis = 'vertical'
): number {
  return detectOverlapDetailed(img1, img2, maxOverlapRatio, axis).overlap;
}

/** Return just the user's visible crop. Automatic stitching must match the
 * same pixels that the preview/export renders, not the uncropped originals. */
export function visibleImageSource(
  source: HTMLImageElement,
  crop: {
    cropTop: number;
    cropBottom: number;
    cropLeft: number;
    cropRight: number;
  }
): CanvasImageSource {
  const visible = getCropRect({
    width: source.naturalWidth,
    height: source.naturalHeight,
    ...crop,
  });
  if (!crop.cropTop && !crop.cropBottom && !crop.cropLeft && !crop.cropRight)
    return source;
  if (visible.width < 10 || visible.height < 10)
    throw new Error('裁剪区域太小，无法自动对齐');
  const canvas = document.createElement('canvas');
  canvas.width = visible.width;
  canvas.height = visible.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法创建裁剪预览');
  context.drawImage(
    source,
    visible.left,
    visible.top,
    visible.width,
    visible.height,
    0,
    0,
    visible.width,
    visible.height
  );
  return canvas;
}
