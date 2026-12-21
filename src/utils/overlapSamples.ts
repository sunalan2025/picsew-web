import type { StitchAxis, OverlapMatch } from './stitching';
interface SampleCandidate {
  v: number;
  error: number;
  support: number;
  mass: number;
}

export interface OverlapSampleOptions {
  /** Exclude unstable fixed UI at the edges of the overlap band. */
  rowStart?: number;
  rowEnd?: number;
  /** Fraction of the worst rows ignored after the edge exclusion. */
  trim?: number;
  /** Horizontal sampling step; larger values keep worker cost bounded. */
  orthStep?: number;
}

/** Pure pixel matcher. Both buffers contain the final/initial edge band of size maxOverlap. */
export function analyzeOverlapSamples(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  sampleSpan: number,
  maxOverlap: number,
  axis: StitchAxis,
  scale = 1,
  options: OverlapSampleOptions = {}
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
  const massAt = (overlap: number) => {
    const fromA = textureA[maxOverlap] - textureA[maxOverlap - overlap];
    const fromB = textureB[overlap] - textureB[0];
    return (fromA + fromB) / 2;
  };
  const maximumMass = massAt(maxOverlap);

  const rowStart = Math.max(0, Math.min(0.45, options.rowStart ?? 0));
  const rowEnd = Math.max(rowStart + 0.1, Math.min(1, options.rowEnd ?? 1));
  const trim = Math.max(0, Math.min(0.5, options.trim ?? 0.12));
  const orthStep = Math.max(1, Math.floor(options.orthStep ?? 2));
  const evaluate = (v: number): number => {
    const margin = Math.floor(v * 0.075);
    const from = Math.max(margin, Math.floor(v * rowStart));
    const to = Math.min(v - margin, Math.ceil(v * rowEnd));
    const stepAxis = Math.max(1, Math.floor((to - from) / 62));
    const rowErrors: number[] = [];
    for (let k = from; k < to; k += stepAxis) {
      let sum = 0;
      let count = 0;
      for (let orth = 2; orth < sampleSpan - 2; orth += orthStep) {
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
    // Ignore the worst rows after excluding unstable fixed edge bands.
    rowErrors.sort((x, y) => x - y);
    const keep = Math.max(1, Math.ceil(rowErrors.length * (1 - trim)));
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
    const mass = massAt(v);
    candidates.push({ v, error: evaluate(v), support: mass / v, mass });
  }
  const matchPool = (pool: SampleCandidate[]): OverlapMatch => {
    if (!pool.length) return empty;
    const sorted = [...pool].sort(
      (x, y) => x.error - y.error || y.support - x.support || y.v - x.v
    );
    const globalBest = sorted[0];
    const acceptableBest = sorted.find((candidate) => candidate.v >= minimum);
    // A tiny blank band can be mathematically perfect but is not a usable seam.
    // Keep content-bearing sub-minimum candidates in the ambiguity search, but do
    // not let an unsupported one hide the best genuinely cropable displacement.
    const best =
      acceptableBest &&
      globalBest.v < minimum &&
      globalBest.support < 0.6
        ? acceptableBest
        : globalBest;
    if (best.v < minimum || best.support < 0.6)
      return {
        ...empty,
        error: best.error,
        suggestedOverlap: Math.round(best.v * scale),
      };

    // If another non-neighbouring displacement matches almost as well and also
    // covers real texture, the source is periodic. There is no pixel-only way to
    // know which period is correct, so fail closed instead of silently deleting
    // or duplicating content. A relative support floor ignores short blank
    // alternatives in sparse documents without ignoring a shorter true period.
    const ambiguityError = best.error + Math.max(0.15, best.error * 0.05);
    const ambiguitySupport = Math.max(0.6, best.support * 0.65);
    let periodicAmbiguity = false;
    const ambiguous = sorted.some((candidate) => {
      if (
        Math.abs(candidate.v - best.v) < 3 ||
        candidate.error > ambiguityError ||
        candidate.support < ambiguitySupport
      )
        return false;
      // Short blank or repeated fragments are common in chat/document content.
      // Only treat a shorter alternative as periodic when it divides the best
      // displacement exactly; otherwise it is usually just a low-texture band.
      const meaningful =
        candidate.v >= Math.floor(best.v * 0.55) ||
        best.v % candidate.v === 0;
      const larger = Math.max(best.v, candidate.v);
      const smaller = Math.min(best.v, candidate.v);
      const periodic =
        best.v % candidate.v === 0 ||
        Math.abs(larger - smaller * Math.round(larger / smaller)) <= 3;
      if (meaningful && periodic) periodicAmbiguity = true;
      return meaningful;
    });
    if (ambiguous)
      return {
        ...empty,
        error: best.error,
        suggestedOverlap: periodicAmbiguity
          ? undefined
          : Math.round(best.v * scale),
      };

    // Compare non-neighbouring alternatives that could actually be accepted.
    // Sub-minimum candidates only participate in the ambiguity guard above.
    const acceptedCandidates = sorted.filter(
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
    if (!high && !medium)
      return {
        ...empty,
        error: best.error,
        suggestedOverlap: Math.round(best.v * scale),
      };

    return {
      overlap: Math.round(best.v * scale),
      confidence: high ? 'high' : 'medium',
      error: best.error,
      uncertain: false,
    };
  };

  // A tiny blank or fixed-UI fragment can be pixel-perfect while containing
  // almost none of the document. Keep it out of the primary ranking unless it
  // covers a substantial part of the available band.
  const hasContent = (candidate: SampleCandidate) =>
    candidate.v >= maxOverlap * 0.3 ||
    candidate.mass >= maximumMass * 0.18;
  const ranked = candidates.filter(hasContent);
  const primary = matchPool(ranked.length ? ranked : candidates);
  if (!primary.uncertain && primary.overlap > 0) return primary;

  // A genuinely short seam can still be highly textured per pixel. Only use
  // those excluded candidates as a fallback when every longer candidate was a
  // poor match; otherwise a tiny repeated fragment could outrank real content.
  const shortTextured = candidates.filter(
    (candidate) =>
      !hasContent(candidate) &&
      candidate.v >= minimum &&
      candidate.support >= 0.6
  );
  if (primary.error > 22 && shortTextured.length) {
    const short = matchPool(shortTextured);
    if (!short.uncertain && short.overlap > 0) return short;
  }
  return primary;
}

interface MatchCluster {
  matches: OverlapMatch[];
  overlap: number;
  error: number;
  weight: number;
}

/**
 * Combine independent sampling views. A single downsampled view can be fooled
 * by fixed UI or repeated message structure; agreeing views are much safer.
 */
export function combineOverlapMatches(
  matches: OverlapMatch[],
  tolerance = 3
): OverlapMatch {
  const valid = matches.filter(
    (match) => !match.uncertain && match.overlap > 0 && Number.isFinite(match.error)
  );
  if (!valid.length) {
    const suggestions = matches
      .filter(
        (match) =>
          (match.suggestedOverlap ?? 0) >= 40 &&
          Number.isFinite(match.error)
      )
      .map((match) => ({
        overlap: match.suggestedOverlap!,
        error: match.error,
      }));
    const suggestionClusters: { overlap: number; error: number; count: number }[] = [];
    for (const suggestion of suggestions.sort((a, b) => a.overlap - b.overlap)) {
      const cluster = suggestionClusters.find(
        (item) => Math.abs(item.overlap - suggestion.overlap) <= tolerance
      );
      if (cluster) {
        cluster.overlap =
          (cluster.overlap * cluster.count + suggestion.overlap) /
          (cluster.count + 1);
        cluster.error =
          (cluster.error * cluster.count + suggestion.error) /
          (cluster.count + 1);
        cluster.count++;
      } else {
        suggestionClusters.push({ ...suggestion, count: 1 });
      }
    }
    suggestionClusters.sort(
      (a, b) => b.count - a.count || a.error - b.error
    );
    if (suggestionClusters[0]?.count >= 2) {
      const consensus = suggestionClusters[0];
      return {
        overlap: Math.round(consensus.overlap),
        confidence:
          consensus.count >= 3 && consensus.error <= 3 ? 'high' : 'medium',
        error: consensus.error,
        uncertain: false,
      };
    }
    const error = matches.reduce(
      (best, match) => Math.min(best, Number.isFinite(match.error) ? match.error : 255),
      255
    );
    return { overlap: 0, confidence: 'low', error, uncertain: true };
  }

  if (valid.length === 1) {
    const only = valid[0];
    const supporting = matches.filter(
      (match) =>
        match !== only &&
        (match.suggestedOverlap ?? 0) > 0 &&
        Math.abs(match.suggestedOverlap! - only.overlap) <= tolerance
    );
    if (supporting.length) {
      const error =
        (only.error +
          supporting.reduce((sum, match) => sum + match.error, 0)) /
        (supporting.length + 1);
      return {
        overlap: only.overlap,
        confidence:
          supporting.length >= 1 && error <= 3 ? 'high' : only.confidence,
        error,
        uncertain: false,
      };
    }
  }

  const clusters: MatchCluster[] = [];
  for (const match of [...valid].sort((a, b) => a.overlap - b.overlap)) {
    const cluster = clusters.find(
      (item) => Math.abs(item.overlap - match.overlap) <= tolerance
    );
    if (cluster) {
      cluster.matches.push(match);
      cluster.overlap =
        cluster.matches.reduce((sum, item) => sum + item.overlap, 0) /
        cluster.matches.length;
      cluster.error =
        cluster.matches.reduce((sum, item) => sum + item.error, 0) /
        cluster.matches.length;
    } else {
      clusters.push({
        matches: [match],
        overlap: match.overlap,
        error: match.error,
        weight: 0,
      });
    }
  }
  for (const cluster of clusters) {
    cluster.weight = cluster.matches.reduce(
      (sum, match) =>
        sum + (match.confidence === 'high' ? 3 : match.confidence === 'medium' ? 2 : 1),
      0
    );
  }
  clusters.sort(
    (a, b) =>
      b.matches.length - a.matches.length ||
      b.weight - a.weight ||
      a.error - b.error
  );
  const best = clusters[0];
  // Confident but incompatible views are exactly the situation where the old
  // single-view matcher silently cropped the wrong rows. Fail closed instead.
  if (clusters.length > 1 && best.matches.length === 1) {
    return { overlap: 0, confidence: 'low', error: best.error, uncertain: true };
  }
  if (best.matches.length === 1) return best.matches[0];
  const high =
    (best.matches.length >= 2 && best.error <= 3) ||
    (best.matches.every((match) => match.confidence === 'high') &&
      best.error <= 10);
  return {
    overlap: Math.round(best.overlap),
    confidence: high ? 'high' : 'medium',
    error: best.error,
    uncertain: false,
  };
}
