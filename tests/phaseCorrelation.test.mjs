import test from 'node:test';
import assert from 'node:assert/strict';
import {
  phaseCorrelate,
  resizeGrayArea,
} from '../src/utils/phaseCorrelation.ts';

function pattern(width, height) {
  const data = new Float32Array(width * height);
  let seed = 0x12345678;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const broad =
        70 * Math.sin((x / width) * Math.PI * 6) +
        55 * Math.cos((y / height) * Math.PI * 8);
      data[y * width + x] = 128 + broad + (seed >>> 24) / 8;
    }
  }
  return data;
}

function translated(source, width, height, shiftX, shiftY) {
  const output = new Float32Array(source.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sourceX = x - shiftX;
      const sourceY = y - shiftY;
      const x0 = Math.floor(sourceX);
      const y0 = Math.floor(sourceY);
      const fx = sourceX - x0;
      const fy = sourceY - y0;
      const sample = (sampleX, sampleY) =>
        sampleX >= 0 && sampleX < width && sampleY >= 0 && sampleY < height
          ? source[sampleY * width + sampleX]
          : 0;
      output[y * width + x] =
        sample(x0, y0) * (1 - fx) * (1 - fy) +
        sample(x0 + 1, y0) * fx * (1 - fy) +
        sample(x0, y0 + 1) * (1 - fx) * fy +
        sample(x0 + 1, y0 + 1) * fx * fy;
    }
  }
  return output;
}

test('phase correlation recovers integer and subpixel translations', () => {
  const width = 128;
  const height = 128;
  const first = pattern(width, height);
  for (const [shiftX, shiftY] of [
    [5, -7],
    [11.5, 13.25],
    [-9.25, 4.5],
  ]) {
    const second = translated(first, width, height, shiftX, shiftY);
    const result = phaseCorrelate(first, second, width, height);
    assert.ok(Math.abs(result.shiftX - shiftX) < 0.75, JSON.stringify(result));
    assert.ok(Math.abs(result.shiftY - shiftY) < 0.75, JSON.stringify(result));
    assert.ok(result.response > 1, JSON.stringify(result));
  }
});

test('area resize produces the requested grayscale plane', () => {
  const rgba = new Uint8ClampedArray([
    255, 0, 0, 255, 0, 255, 0, 255,
    0, 0, 255, 255, 255, 255, 255, 255,
  ]);
  const gray = resizeGrayArea(rgba, 2, 2, 1, 1);
  assert.equal(gray.length, 1);
  assert.ok(Math.abs(gray[0] - 127.5) < 0.001);
});

test('phase correlation rejects malformed planes', () => {
  assert.deepEqual(phaseCorrelate(new Float32Array(4), new Float32Array(4), 3, 3), {
    shiftX: 0,
    shiftY: 0,
    response: 0,
  });
});
