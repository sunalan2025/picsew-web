import type { StitchedImage } from '../types';

export type CrossAxisConfidence = 'high' | 'medium' | 'low';

export interface CrossAxisShiftEstimate {
  /** Content translation from the previous image into the next image. */
  shift: number;
  confidence: CrossAxisConfidence;
  response: number;
}

export interface CrossAxisAlignmentResult {
  images: StitchedImage[];
  applied: boolean;
  padded: boolean;
  size: number;
}

const unknownShift: CrossAxisShiftEstimate = {
  shift: 0,
  confidence: 'low',
  response: 0,
};

/**
 * Align the cross axis without rescaling screenshot content.
 *
 * Each shift describes how far the next image's content moved in source pixels.
 * The visible rectangles are projected into the first image's coordinate frame,
 * then reduced to their common intersection. If the rectangles do not overlap,
 * a bounded union is used and the missing area is padded instead.
 */
export function alignCrossAxis(
  images: StitchedImage[],
  shifts: CrossAxisShiftEstimate[],
  direction: 'vertical' | 'horizontal'
): CrossAxisAlignmentResult {
  if (images.length < 2 || shifts.length !== images.length - 1)
    return { images, applied: false, padded: false, size: 0 };
  if (
    shifts.some(
      (shift) =>
        shift.confidence === 'low' ||
        !Number.isFinite(shift.shift) ||
        Math.abs(shift.shift) > 4096
    )
  )
    return { images, applied: false, padded: false, size: 0 };

  const vertical = direction === 'vertical';
  const offsets = [0];
  let accumulated = 0;
  for (const shift of shifts) {
    accumulated += shift.shift;
    offsets.push(Math.round(accumulated));
  }

  const intervals = images.map((image, index) => {
    const dimension = vertical ? image.width : image.height;
    const startCrop = vertical ? image.cropLeft : image.cropTop;
    const endCrop = vertical ? image.cropRight : image.cropBottom;
    const start = startCrop - offsets[index];
    const end = dimension - endCrop - offsets[index];
    return { start, end, size: Math.max(0, end - start) };
  });
  const intersectionStart = Math.max(...intervals.map((interval) => interval.start));
  const intersectionEnd = Math.min(...intervals.map((interval) => interval.end));
  const intersectionSize = intersectionEnd - intersectionStart;
  const narrowest = Math.min(...intervals.map((interval) => interval.size));
  const widest = Math.max(...intervals.map((interval) => interval.size));
  const base = images.map(clearPadding);
  const changedFrom = (next: StitchedImage[]) =>
    next.some((image, index) => JSON.stringify(image) !== JSON.stringify(images[index]));

  if (intersectionSize >= Math.max(32, Math.floor(narrowest * 0.35))) {
    const next = base.map((image, index) => {
      if (vertical) {
        return {
          ...image,
          cropLeft: Math.max(
            image.cropLeft,
            intersectionStart + offsets[index]
          ),
          cropRight: Math.max(
            image.cropRight,
            image.width - intersectionEnd - offsets[index]
          ),
        };
      }
      return {
        ...image,
        cropTop: Math.max(image.cropTop, intersectionStart + offsets[index]),
        cropBottom: Math.max(
          image.cropBottom,
          image.height - intersectionEnd - offsets[index]
        ),
      };
    });
    return {
      images: next,
      applied: changedFrom(next),
      padded: false,
      size: intersectionSize,
    };
  }

  const unionStart = Math.min(...intervals.map((interval) => interval.start));
  const unionEnd = Math.max(...intervals.map((interval) => interval.end));
  const unionSize = unionEnd - unionStart;
  if (
    unionSize > Math.ceil(widest * 2.5) ||
    unionSize < 1 ||
    intervals.some(
      (interval) =>
        interval.start - unionStart > widest ||
        unionEnd - interval.end > widest
    )
  )
    return { images, applied: false, padded: false, size: 0 };

  const next = base.map((image, index) => {
    const interval = intervals[index];
    const before = Math.max(0, interval.start - unionStart);
    const after = Math.max(0, unionEnd - interval.end);
    return vertical
      ? { ...image, padLeft: before, padRight: after }
      : { ...image, padTop: before, padBottom: after };
  });
  return {
    images: next,
    applied: changedFrom(next),
    padded: true,
    size: unionSize,
  };
}

/** Padding is generated alignment state, never part of the original bitmap. */
export function clearPadding(image: StitchedImage): StitchedImage {
  const {
    padLeft: _padLeft,
    padRight: _padRight,
    padTop: _padTop,
    padBottom: _padBottom,
    ...rest
  } = image;
  return rest;
}

export { unknownShift };
