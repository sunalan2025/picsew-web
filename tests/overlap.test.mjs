import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeOverlapSamples, findBestOverlapFromSamples } from '../src/utils/stitching.ts';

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
    max = 88,
    period = 32;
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
    assert.equal(result.uncertain, true, `${axis}: ${JSON.stringify(result)}`);
    assert.equal(result.overlap, 0, `${axis}: ${JSON.stringify(result)}`);
  }
});
