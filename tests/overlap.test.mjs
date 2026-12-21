import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeOverlapSamples, combineOverlapMatches, findBestOverlapFromSamples } from '../src/utils/stitching.ts';

function color(x, y) {
  const v = (x * 27 + y * 51 + x * y * 17) % 256;
  return [v, (v + y * 23) % 256, (v + x * 31) % 256, 255];
}
function strips(axis, overlap, span = 32, max = 110) {
  const width = axis === 'vertical' ? span : max;
  const height = axis === 'vertical' ? max : span;
  const a = new Uint8ClampedArray(width * height * 4);
  const b = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const bX = axis === 'horizontal' ? x + max - overlap : x;
    const bY = axis === 'vertical' ? y + max - overlap : y;
    a.set(color(x, y), (y * width + x) * 4);
    b.set(color(bX, bY), (y * width + x) * 4);
  }
  return { a, b, span, max };
}
test('matches vertical screenshot seams', () => {
  const { a, b, span, max } = strips('vertical', 68);
  assert.equal(findBestOverlapFromSamples(a, b, span, max, 'vertical'), 68);
});
test('matches horizontal photo strip seams', () => {
  const { a, b, span, max } = strips('horizontal', 74);
  assert.equal(findBestOverlapFromSamples(a, b, span, max, 'horizontal'), 74);
});
test('handles 1600+ pixel overlaps after downsampling without the 600px ceiling', () => {
  const { a, b, span, max } = strips('vertical', 242, 32, 300);
  const result = analyzeOverlapSamples(a, b, span, max, 'vertical', 8);
  assert.equal(result.overlap, 1936);
  assert.equal(result.uncertain, false);
});
test('rejects unrelated screenshots rather than deleting image content', () => {
  const { a, b, span, max } = strips('vertical', 68);
  b.fill(0);
  assert.equal(findBestOverlapFromSamples(a, b, span, max, 'vertical'), 0);
});
test('rejects blank and repetitive background without a unique alignment', () => {
  const width = 32, height = 110;
  const a = new Uint8ClampedArray(width * height * 4);
  const b = new Uint8ClampedArray(width * height * 4);
  a.fill(240); b.fill(240);
  assert.equal(analyzeOverlapSamples(a, b, width, height, 'vertical').overlap, 0);
});
test('prefers the full-content seam over a short textured exact band', () => {
  const span = 64,
    max = 120,
    trueOverlap = 90,
    shortOverlap = 20;
  const a = new Uint8ClampedArray(span * max * 4);
  const b = new Uint8ClampedArray(span * max * 4);
  const pixel = (along, across, noise = 0) => {
    const ink = (along * 73 + across * 151 + along * across * 17) % 256 < 90;
    const base = ink ? 40 : 245;
    return [base + noise, base + noise, base + noise, 255];
  };
  for (let y = 0; y < max; y++)
    for (let x = 0; x < span; x++) {
      const index = (y * span + x) * 4;
      a.set(pixel(y, x), index);
      b.set(pixel(y + max - trueOverlap, x, ((y + x) % 3) - 1), index);
    }
  // Texture outside the real overlap raises the full-band mass ceiling without
  // creating another plausible seam.
  for (let y = 0; y < max - trueOverlap; y++)
    for (let x = 0; x < span; x++) {
      const stripe = (x + y) % 2 === 0 ? 0 : 255;
      a.set([stripe, stripe, stripe, 255], (y * span + x) * 4);
      b.set(
        [255 - stripe, 255 - stripe, 255 - stripe, 255],
        ((trueOverlap + y) * span + x) * 4
      );
    }
  // This non-periodic band is pixel-perfect and has high average texture, but
  // covers only a small fraction of the available document.
  for (let y = 0; y < shortOverlap; y++)
    for (let x = 0; x < span; x++) {
      const stripe =
        (x * 17 + y * 31 + x * y * 7) % 256 < 128 ? 20 : 235;
      a.set(
        [stripe, stripe, stripe, 255],
        ((max - shortOverlap + y) * span + x) * 4
      );
      b.set([stripe, stripe, stripe, 255], (y * span + x) * 4);
    }
  const result = analyzeOverlapSamples(a, b, span, max, 'vertical', 1, {
    rowStart: 0.2,
    rowEnd: 0.8,
    trim: 0.1,
    orthStep: 2,
  });
  assert.equal(result.overlap, trueOverlap, JSON.stringify(result));
  assert.equal(result.uncertain, false, JSON.stringify(result));
});
test('preserves a short high-texture seam when longer candidates are poor', () => {
  const span = 64,
    max = 300,
    trueOverlap = 50;
  const a = new Uint8ClampedArray(span * max * 4);
  const b = new Uint8ClampedArray(span * max * 4);
  const pixel = (along, across) => {
    const ink = (along * 73 + across * 151 + along * across * 17) % 256 < 128;
    const value = ink ? 20 : 235;
    return [value, value, value, 255];
  };
  for (let y = 0; y < max; y++)
    for (let x = 0; x < span; x++) {
      const index = (y * span + x) * 4;
      a.set(pixel(y, x), index);
      b.set(pixel(y + max - trueOverlap, x), index);
    }
  const result = analyzeOverlapSamples(a, b, span, max, 'vertical');
  assert.equal(result.overlap, trueOverlap, JSON.stringify(result));
  assert.equal(result.uncertain, false, JSON.stringify(result));
});
test('does not guess on edge strips too small to align', () => {
  const { a, b, span } = strips('horizontal', 64);
  assert.equal(findBestOverlapFromSamples(a, b, span, 30, 'horizontal'), 0);
});
test('rejects periodic table matches instead of choosing a longer false seam', () => {
  const span = 96,
    max = 220,
    period = 88;
  const a = new Uint8ClampedArray(max * span * 4);
  const b = new Uint8ClampedArray(max * span * 4);
  const tablePixel = (x, y) => {
    const localX = x % period;
    return [
      (localX * 3 + y * 5) & 255,
      (localX * 7 + y * 11) & 255,
      (localX * 13 + y * 17) & 255,
      255,
    ];
  };
  for (let y = 0; y < span; y++)
    for (let x = 0; x < max; x++) {
      const index = (y * max + x) * 4;
      a.set(tablePixel(x, y), index);
      b.set(tablePixel(x + max - period, y), index);
    }
  const result = analyzeOverlapSamples(a, b, span, max, 'horizontal');
  assert.equal(result.uncertain, true, JSON.stringify(result));
  assert.equal(result.overlap, 0, JSON.stringify(result));
});

test('rejects a longer periodic seam when the true seam is below the acceptance minimum', () => {
  const span = 64,
    max = 88;
  for (const period of [20, 32]) {
    for (const axis of ['horizontal', 'vertical']) {
      const width = axis === 'horizontal' ? max : span;
      const height = axis === 'vertical' ? max : span;
      const a = new Uint8ClampedArray(width * height * 4);
      const b = new Uint8ClampedArray(width * height * 4);
      const pixel = (along, across) => {
        const local = along % period;
        const ink = (local * 13 + across * 7) % 11 < 7;
        return ink
          ? [
              (local * 3 + across * 5) & 255,
              (local * 7 + across * 11) & 255,
              (local * 13 + across * 17) & 255,
              255,
            ]
          : [247, 248, 250, 255];
      };
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const along = axis === 'horizontal' ? x : y;
          const across = axis === 'horizontal' ? y : x;
          const index = (y * width + x) * 4;
          a.set(pixel(along, across), index);
          b.set(pixel(along + max - period, across), index);
        }
      const result = analyzeOverlapSamples(a, b, span, max, axis);
      assert.equal(result.uncertain, true, `${axis}/${period}: ${JSON.stringify(result)}`);
      assert.equal(result.overlap, 0, `${axis}/${period}: ${JSON.stringify(result)}`);
    }
  }
});

test('consensus overrides one systematically displaced sampling view', () => {
  const result = combineOverlapMatches([
    { overlap: 1475, confidence: 'high', error: 2.5, uncertain: false },
    { overlap: 1403, confidence: 'high', error: 1.4, uncertain: false },
    { overlap: 1403, confidence: 'medium', error: 1.7, uncertain: false },
  ]);
  assert.equal(result.overlap, 1403);
  assert.equal(result.confidence, 'high');
  assert.equal(result.uncertain, false);
});

test('agreeing suggested overlaps recover seams rejected by every single view', () => {
  const result = combineOverlapMatches([
    { overlap: 0, confidence: 'low', error: 1.1, uncertain: true, suggestedOverlap: 653 },
    { overlap: 0, confidence: 'low', error: 0.9, uncertain: true, suggestedOverlap: 653 },
    { overlap: 0, confidence: 'low', error: 1.0, uncertain: true, suggestedOverlap: 653 },
  ]);
  assert.equal(result.overlap, 653);
  assert.equal(result.confidence, 'high');
  assert.equal(result.uncertain, false);
});

test('agreeing medium views and one supporting suggestion are high confidence', () => {
  const mediumConsensus = combineOverlapMatches([
    { overlap: 1326, confidence: 'medium', error: 1.36, uncertain: false },
    { overlap: 1326, confidence: 'medium', error: 1.1, uncertain: false },
    { overlap: 1326, confidence: 'medium', error: 1.17, uncertain: false },
  ]);
  assert.equal(mediumConsensus.confidence, 'high');
  assert.equal(mediumConsensus.uncertain, false);

  const supported = combineOverlapMatches([
    { overlap: 1449, confidence: 'medium', error: 0.92, uncertain: false },
    { overlap: 0, confidence: 'low', error: 0.65, uncertain: true, suggestedOverlap: 1449 },
    { overlap: 0, confidence: 'low', error: 0.46, uncertain: true },
  ]);
  assert.equal(supported.overlap, 1449);
  assert.equal(supported.confidence, 'high');
  assert.equal(supported.uncertain, false);
});

test('incompatible confident views fail closed instead of cropping silently', () => {
  const result = combineOverlapMatches([
    { overlap: 1475, confidence: 'high', error: 1, uncertain: false },
    { overlap: 1403, confidence: 'high', error: 1, uncertain: false },
  ]);
  assert.equal(result.overlap, 0);
  assert.equal(result.uncertain, true);
});
