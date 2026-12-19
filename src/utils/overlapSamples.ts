import type { StitchAxis, OverlapMatch } from './stitching';
interface SampleCandidate {
  v: number;
  error: number;
  support: number;
}

/** Pure pixel matcher. Both buffers contain the final/initial edge band of size maxOverlap. */
export function analyzeOverlapSamples(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  sampleSpan: number,
  maxOverlap: number,
  axis: StitchAxis,
  scale = 1
): OverlapMatch {
  const empty: OverlapMatch = {
    overlap: 0,
    confidence: 'low',
    error: 255,
    uncertain: true,
  };
  const width = axis === 'vertical' ? sampleSpan : maxOverlap;
  const height = axis === 'vertical' ? maxOverlap : sampleSpan;
  if (
    !Number.isFinite(scale) ||
    scale <= 0 ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 8 ||
    height < 8 ||
    a.length !== width * height * 4 ||
    b.length !== a.length
  ) {
    return empty;
  }

  // Texture is crucial: a solid/monochrome screenshot has infinitely many
  // mathematically identical seams, so it should never be cropped automatically.
  let texture = 0;
  let textureCount = 0;
  for (let row = 2; row < height - 1; row += 4) {
    for (let col = 2; col < width - 1; col += 4) {
      const p = (row * width + col) * 4;
      const neighbor = axis === 'vertical' ? p - width * 4 : p - 4;
      texture +=
        Math.abs(a[p] - a[neighbor]) +
        Math.abs(a[p + 1] - a[neighbor + 1]) +
        Math.abs(a[p + 2] - a[neighbor + 2]);
      textureCount++;
    }
  }
  // Sparse document screenshots contain broad white regions separated by thin
  // text strokes. A threshold of 3.4 rejected actual 8-image fixtures even
  // when the correct overlap had pixel-perfect zero error.
  if (!textureCount || texture / (textureCount * 3) < 1.2) return empty;

  const minimum = Math.max(5, Math.ceil(40 / scale));
  // Search below the acceptance minimum as well. A repeated pattern can have a
  // true 32 px seam and an exact 64 px alternative; ignoring the short seam
  // would make the longer, wrong period look unambiguous.
  const searchMinimum = Math.max(8, Math.ceil(12 / scale));
  if (maxOverlap < minimum || maxOverlap < searchMinimum) return empty;

  // Measure how much real texture each possible seam covers. A blank band can
  // tie the genuine seam at zero error, but it must not outrank text or UI
  // structure. Conversely, two textured periodic matches are genuinely
  // ambiguous and must never be resolved by simply choosing the longer one.
  const texturePrefix = (data: Uint8ClampedArray) => {
    const prefix = new Float64Array(maxOverlap + 1);
    for (let along = 1; along < maxOverlap; along++) {
      let sum = 0;
      let count = 0;
      for (let orth = 2; orth < sampleSpan - 2; orth += 2) {
        const current =
          axis === 'vertical'
            ? (along * sampleSpan + orth) * 4
            : (orth * maxOverlap + along) * 4;
        const previous =
          axis === 'vertical' ? current - sampleSpan * 4 : current - 4;
        sum +=
          Math.abs(data[current] - data[previous]) +
          Math.abs(data[current + 1] - data[previous + 1]) +
          Math.abs(data[current + 2] - data[previous + 2]);
        count++;
      }
      prefix[along + 1] =
        prefix[along] + (count ? sum / (3 * count) : 0);
    }
    return prefix;
  };
  const textureA = texturePrefix(a);
  const textureB = texturePrefix(b);
  const supportAt = (overlap: number) => {
    const fromA = textureA[maxOverlap] - textureA[maxOverlap - overlap];
    const fromB = textureB[overlap] - textureB[0];
    return (fromA + fromB) / (2 * overlap);
  };

  const evaluate = (v: number): number => {
    const margin = Math.floor(v * 0.075);
    const from = margin;
    const to = v - margin;
    const stepAxis = Math.max(1, Math.floor((to - from) / 62));
    const rowErrors: number[] = [];
    for (let k = from; k < to; k += stepAxis) {
      let sum = 0;
      let count = 0;
      for (let orth = 2; orth < sampleSpan - 2; orth += 2) {
        const ia =
          axis === 'vertical'
            ? ((maxOverlap - v + k) * sampleSpan + orth) * 4
            : (orth * maxOverlap + (maxOverlap - v + k)) * 4;
        const ib =
          axis === 'vertical'
            ? (k * sampleSpan + orth) * 4
            : (orth * maxOverlap + k) * 4;
        sum +=
          Math.abs(a[ia] - b[ib]) +
          Math.abs(a[ia + 1] - b[ib + 1]) +
          Math.abs(a[ia + 2] - b[ib + 2]);
        count++;
      }
      if (count) rowErrors.push(sum / (3 * count));
    }
    if (!rowErrors.length) return 255;
    // Ignore the worst 12% of rows. Screen-recording clocks, sticky
    // headers, and dynamic footers often disagree while body text matches.
    rowErrors.sort((x, y) => x - y);
    const keep = Math.max(1, Math.ceil(rowErrors.length * 0.88));
    let total = 0;
    for (let i = 0; i < keep; i++) total += rowErrors[i];
    return total / keep;
  };

  // Search at native scroll-axis resolution, without rounding seam coordinates.
  // Search EVERY possible displacement: a coarse stride can completely miss
  // the one correct offset in text-rich or JPEG-compressed screenshots,
  // especially with fixed navigation bars. 340 candidates remain inexpensive.
  const candidates: SampleCandidate[] = [];
  for (let v = searchMinimum; v <= maxOverlap; v++) {
    candidates.push({ v, error: evaluate(v), support: supportAt(v) });
  }
  // Prefer a textured exact match over an equally exact blank band. Length is
  // only the final tie-breaker; repeated tables can otherwise win by covering
  // two identical periods instead of the true single-period overlap.
  candidates.sort(
    (x, y) => x.error - y.error || y.support - x.support || y.v - x.v
  );
  const best = candidates[0];
  if (best.v < minimum || best.support < 0.6)
    return { ...empty, error: best.error };

  // If another non-neighbouring displacement matches almost as well and also
  // covers real texture, the source is periodic. There is no pixel-only way to
  // know which period is correct, so fail closed instead of silently deleting
  // or duplicating content. A relative support floor ignores short blank
  // alternatives in sparse documents without ignoring a shorter true period.
  const ambiguityError = best.error + Math.max(0.15, best.error * 0.05);
  const ambiguitySupport = Math.max(0.6, best.support * 0.65);
  const ambiguous = candidates.some(
    (candidate) =>
      Math.abs(candidate.v - best.v) >= 3 &&
      candidate.error <= ambiguityError &&
      candidate.support >= ambiguitySupport
  );
  if (ambiguous) return { ...empty, error: best.error };

  // Compare non-neighbouring alternatives that could actually be accepted.
  // Sub-minimum candidates only participate in the ambiguity guard above.
  const acceptedCandidates = candidates.filter(
    (candidate) => candidate.v >= minimum
  );
  const runner = acceptedCandidates.find((x) => Math.abs(x.v - best.v) >= 3);
  const marginScore = runner ? runner.error - best.error : 255;
  // A very short blank portion often looks like another "perfect" match.
  // Compare a pixel-exact long seam with competitors that span at least 55%
  // of its content. A repeated wallpaper has several such long ties and is
  // still rejected. For the real eight PNG test, the right seams have error 0
  // but the global runner gaps range from 0.005 to ~3.8 because of white space.
  const meaningfulRunner = acceptedCandidates.find(
    (x) => Math.abs(x.v - best.v) >= 3 && x.v >= Math.floor(best.v * 0.55)
  );
  const exactLongMatch =
    scale === 1 &&
    best.error <= 0.15 &&
    best.v >= Math.max(minimum, Math.floor(maxOverlap * 0.2)) &&
    (!meaningfulRunner || meaningfulRunner.error - best.error >= 2.0);
  const high = exactLongMatch || (best.error <= 10 && marginScore >= 4);
  const medium = best.error <= 22 && marginScore >= 2.2;
  if (!high && !medium) return { ...empty, error: best.error };

  return {
    overlap: Math.round(best.v * scale),
    confidence: high ? 'high' : 'medium',
    error: best.error,
    uncertain: false,
  };
}
