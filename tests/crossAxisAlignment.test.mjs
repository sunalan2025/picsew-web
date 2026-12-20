import test from 'node:test';
import assert from 'node:assert/strict';
import { alignCrossAxis, applyManualCrop, restoreAlignmentCrops } from '../src/utils/crossAxisAlignment.ts';
import { getStitchedLayout, restoreOriginalImages } from '../src/utils/imageState.ts';

const image = (id, width, height = 1000, extra = {}) => ({
  id,
  name: id,
  src: '',
  width,
  height,
  cropTop: 0,
  cropBottom: 0,
  cropLeft: 0,
  cropRight: 0,
  ...extra,
});
const shift = (value, confidence = 'high') => ({
  shift: value,
  confidence,
  response: confidence === 'high' ? 50 : 15,
});

test('cross-axis alignment crops to the common content interval without scaling', () => {
  const images = [image('a', 400), image('b', 380), image('c', 420)];
  const result = alignCrossAxis(images, [shift(10), shift(-5)], 'vertical');
  assert.equal(result.applied, true);
  assert.equal(result.padded, false);
  assert.equal(result.size, 370);
  assert.deepEqual(
    result.images.map((item) => [item.cropLeft, item.cropRight]),
    [[0, 30], [10, 0], [5, 45]]
  );
  const layout = getStitchedLayout(result.images, [100], 0, 'vertical');
  assert.equal(layout.width, 370);
  assert.ok(layout.placements.every((placement) => placement.scale === 1));
});

test('alignment only trims existing manual crops and never restores hidden pixels', () => {
  const images = [
    image('a', 400, 1000, { cropLeft: 20, cropRight: 10 }),
    image('b', 380, 1000, { cropLeft: 5, cropRight: 15 }),
  ];
  const result = alignCrossAxis(images, [shift(10)], 'vertical');
  assert.equal(result.size, 335);
  assert.deepEqual(
    result.images.map((item) => [item.cropLeft, item.cropRight]),
    [[20, 45], [30, 15]]
  );
});

test('disjoint visible rectangles use bounded padding instead of scaling', () => {
  const images = [image('a', 200), image('b', 200)];
  const result = alignCrossAxis(images, [shift(200)], 'vertical');
  assert.equal(result.applied, true);
  assert.equal(result.padded, true);
  assert.equal(result.size, 400);
  assert.deepEqual(
    result.images.map((item) => [item.padLeft, item.padRight]),
    [[200, 0], [0, 200]]
  );
  const layout = getStitchedLayout(result.images, [0], 0, 'vertical');
  assert.equal(layout.width, 400);
  assert.equal(layout.placements[0].x, 200);
  assert.equal(layout.placements[1].x, 0);
});

test('horizontal stitching aligns the top and bottom edges', () => {
  const images = [image('a', 500, 300), image('b', 500, 260)];
  const result = alignCrossAxis(images, [shift(20)], 'horizontal');
  assert.equal(result.size, 240);
  assert.deepEqual(
    result.images.map((item) => [item.cropTop, item.cropBottom]),
    [[0, 60], [20, 0]]
  );
  const layout = getStitchedLayout(result.images, [100], 0, 'horizontal');
  assert.equal(layout.height, 240);
  assert.ok(layout.placements.every((placement) => placement.scale === 1));
});

test('repeated alignment restores generated trims before reapplying them', () => {
  const images = [image('a', 400), image('b', 380)];
  const first = alignCrossAxis(images, [shift(10)], 'vertical').images;
  const second = alignCrossAxis(first, [shift(10)], 'vertical');
  assert.equal(second.applied, false);
  assert.deepEqual(
    second.images.map((item) => [item.cropLeft, item.cropRight, item.autoCrop]),
    [
      [0, 30, { left: 0, right: 30, top: 0, bottom: 0 }],
      [10, 0, { left: 10, right: 0, top: 0, bottom: 0 }],
    ]
  );
});

test('switching axes removes generated trims but preserves manual crops', () => {
  const source = image('a', 400, 800, {
    cropLeft: 25,
    cropRight: 30,
    autoCrop: { left: 10, right: 5, top: 0, bottom: 0 },
    padLeft: 4,
  });
  const restored = restoreAlignmentCrops(source);
  assert.deepEqual(
    [restored.cropLeft, restored.cropRight, restored.autoCrop, restored.padLeft],
    [15, 25, undefined, undefined]
  );
});

test('manual crop edits keep the generated-trim ledger accurate', () => {
  const source = image('a', 400, 800, {
    cropLeft: 30,
    autoCrop: { left: 20, right: 0, top: 0, bottom: 0 },
  });
  const reduced = applyManualCrop(source, 'cropLeft', 25);
  assert.equal(reduced.cropLeft, 25);
  assert.equal(reduced.autoCrop.left, 15);
  const restored = applyManualCrop(reduced, 'cropLeft', 10);
  assert.equal(restored.cropLeft, 10);
  assert.equal(restored.autoCrop, undefined);
  const increased = applyManualCrop(source, 'cropLeft', 35);
  assert.equal(increased.autoCrop.left, 20);
});

test('low-confidence shifts fail closed and leave the project untouched', () => {
  const images = [image('a', 400), image('b', 380)];
  const result = alignCrossAxis(images, [shift(10, 'low')], 'vertical');
  assert.equal(result.applied, false);
  assert.equal(result.images, images);
});

test('restoring originals removes generated padding', () => {
  const restored = restoreOriginalImages([
    image('a', 200, 1000, {
      padLeft: 40,
      padRight: 10,
      cropLeft: 5,
      autoCrop: { left: 5, right: 0, top: 0, bottom: 0 },
    }),
  ]);
  assert.equal(restored[0].padLeft, undefined);
  assert.equal(restored[0].padRight, undefined);
  assert.equal(restored[0].autoCrop, undefined);
  assert.equal(restored[0].cropLeft, 0);
});
