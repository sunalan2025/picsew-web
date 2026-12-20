export interface PhaseCorrelationResult {
  shiftX: number;
  shiftY: number;
  response: number;
}

/** Area-downsample RGBA pixels to a compact grayscale plane. */
export function resizeGrayArea(
  data: Uint8ClampedArray,
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number
): Float32Array {
  if (
    data.length !== sourceWidth * sourceHeight * 4 ||
    sourceWidth < 1 ||
    sourceHeight < 1 ||
    targetWidth < 1 ||
    targetHeight < 1
  )
    return new Float32Array(targetWidth * targetHeight);
  const output = new Float32Array(targetWidth * targetHeight);
  for (let y = 0; y < targetHeight; y++) {
    const top = Math.floor((y * sourceHeight) / targetHeight);
    const bottom = Math.max(
      top + 1,
      Math.floor(((y + 1) * sourceHeight) / targetHeight)
    );
    for (let x = 0; x < targetWidth; x++) {
      const left = Math.floor((x * sourceWidth) / targetWidth);
      const right = Math.max(
        left + 1,
        Math.floor(((x + 1) * sourceWidth) / targetWidth)
      );
      let sum = 0;
      let count = 0;
      for (let sourceY = top; sourceY < bottom; sourceY++) {
        for (let sourceX = left; sourceX < right; sourceX++) {
          const index = (sourceY * sourceWidth + sourceX) * 4;
          sum +=
            0.299 * data[index] +
            0.587 * data[index + 1] +
            0.114 * data[index + 2];
          count++;
        }
      }
      output[y * targetWidth + x] = count ? sum / count : 0;
    }
  }
  return output;
}

function fft(real: Float32Array, imaginary: Float32Array, inverse: boolean) {
  const size = real.length;
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [real[i], real[j]] = [real[j], real[i]];
      [imaginary[i], imaginary[j]] = [imaginary[j], imaginary[i]];
    }
  }

  for (let length = 2; length <= size; length <<= 1) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / length;
    const stepReal = Math.cos(angle);
    const stepImaginary = Math.sin(angle);
    const half = length >> 1;
    for (let start = 0; start < size; start += length) {
      let twiddleReal = 1;
      let twiddleImaginary = 0;
      for (let offset = 0; offset < half; offset++) {
        const even = start + offset;
        const odd = even + half;
        const oddReal =
          real[odd] * twiddleReal - imaginary[odd] * twiddleImaginary;
        const oddImaginary =
          real[odd] * twiddleImaginary + imaginary[odd] * twiddleReal;
        real[odd] = real[even] - oddReal;
        imaginary[odd] = imaginary[even] - oddImaginary;
        real[even] += oddReal;
        imaginary[even] += oddImaginary;
        const nextTwiddleReal =
          twiddleReal * stepReal - twiddleImaginary * stepImaginary;
        twiddleImaginary =
          twiddleReal * stepImaginary + twiddleImaginary * stepReal;
        twiddleReal = nextTwiddleReal;
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < size; i++) {
      real[i] /= size;
      imaginary[i] /= size;
    }
  }
}

function fft2(
  real: Float32Array,
  imaginary: Float32Array,
  width: number,
  height: number,
  inverse: boolean
) {
  const rowReal = new Float32Array(width);
  const rowImaginary = new Float32Array(width);
  for (let y = 0; y < height; y++) {
    const offset = y * width;
    rowReal.set(real.subarray(offset, offset + width));
    rowImaginary.set(imaginary.subarray(offset, offset + width));
    fft(rowReal, rowImaginary, inverse);
    real.set(rowReal, offset);
    imaginary.set(rowImaginary, offset);
  }

  const columnReal = new Float32Array(height);
  const columnImaginary = new Float32Array(height);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      columnReal[y] = real[y * width + x];
      columnImaginary[y] = imaginary[y * width + x];
    }
    fft(columnReal, columnImaginary, inverse);
    for (let y = 0; y < height; y++) {
      real[y * width + x] = columnReal[y];
      imaginary[y * width + x] = columnImaginary[y];
    }
  }
}

/**
 * Phase correlation for equal-sized, power-of-two grayscale planes.
 *
 * Unlike row-error matching, this uses the whole 2D layout. Repeated message
 * cards can tie the pixel matcher at several displacements, while their
 * surrounding text and controls still produce one dominant global shift.
 */
export function phaseCorrelate(
  first: Float32Array,
  second: Float32Array,
  width: number,
  height: number
): PhaseCorrelationResult {
  if (
    first.length !== width * height ||
    second.length !== first.length ||
    width < 8 ||
    height < 8 ||
    (width & (width - 1)) !== 0 ||
    (height & (height - 1)) !== 0
  ) {
    return { shiftX: 0, shiftY: 0, response: 0 };
  }

  const windowX = new Float32Array(width);
  const windowY = new Float32Array(height);
  for (let i = 0; i < width; i++)
    windowX[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (width - 1));
  for (let i = 0; i < height; i++)
    windowY[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (height - 1));

  const realA = new Float32Array(first.length);
  const imaginaryA = new Float32Array(first.length);
  const realB = new Float32Array(second.length);
  const imaginaryB = new Float32Array(second.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const window = windowX[x] * windowY[y];
      realA[index] = first[index] * window;
      realB[index] = second[index] * window;
    }
  }
  fft2(realA, imaginaryA, width, height, false);
  fft2(realB, imaginaryB, width, height, false);

  const correlatedReal = new Float32Array(first.length);
  const correlatedImaginary = new Float32Array(first.length);
  for (let i = 0; i < first.length; i++) {
    const real = realA[i] * realB[i] + imaginaryA[i] * imaginaryB[i];
    const imaginary =
      imaginaryA[i] * realB[i] - realA[i] * imaginaryB[i];
    const magnitude = Math.hypot(real, imaginary);
    if (magnitude > 0) {
      correlatedReal[i] = real / magnitude;
      correlatedImaginary[i] = imaginary / magnitude;
    }
  }
  fft2(correlatedReal, correlatedImaginary, width, height, true);

  let peakIndex = 0;
  let peak = 0;
  let total = 0;
  for (let i = 0; i < correlatedReal.length; i++) {
    const magnitude = Math.hypot(
      correlatedReal[i],
      correlatedImaginary[i]
    );
    total += magnitude;
    if (magnitude > peak) {
      peak = magnitude;
      peakIndex = i;
    }
  }
  const peakX = peakIndex % width;
  const peakY = Math.floor(peakIndex / width);
  const magnitudeAt = (x: number, y: number) => {
    const wrappedX = (x + width) % width;
    const wrappedY = (y + height) % height;
    const index = wrappedY * width + wrappedX;
    return Math.hypot(correlatedReal[index], correlatedImaginary[index]);
  };
  const subpixel = (left: number, center: number, right: number) => {
    const denominator = left - 2 * center + right;
    if (Math.abs(denominator) < 1e-12) return 0;
    return Math.max(-0.5, Math.min(0.5, (0.5 * (left - right)) / denominator));
  };
  const signedX = peakX > width / 2 ? peakX - width : peakX;
  const signedY = peakY > height / 2 ? peakY - height : peakY;
  const refinedX =
    signedX +
    subpixel(
      magnitudeAt(peakX - 1, peakY),
      peak,
      magnitudeAt(peakX + 1, peakY)
    );
  const refinedY =
    signedY +
    subpixel(
      magnitudeAt(peakX, peakY - 1),
      peak,
      magnitudeAt(peakX, peakY + 1)
    );
  return {
    shiftX: -refinedX,
    shiftY: -refinedY,
    response: total > 0 ? (peak * width * height) / total : 0,
  };
}
