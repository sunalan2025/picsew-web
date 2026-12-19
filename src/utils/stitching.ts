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
  return samples.length
    ? combineOverlapMatches(samples.map(analyzeOverlapSample))
    : noMatch();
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
    return combineOverlapMatches(samples.map(analyzeOverlapSample));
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
      finish(() => resolve(event.data));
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
