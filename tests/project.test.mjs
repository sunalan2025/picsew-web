import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyProject, projectsEqual, pushProject } from '../src/utils/project.ts';
import { getStitchedLayout } from '../src/utils/imageState.ts';
import { anchorAnnotation, mapAnnotation } from '../src/utils/annotations.ts';
import { mockupOutputSize } from '../src/utils/mockup.ts';
import { commonEdgeBands } from '../src/utils/fixedBars.ts';
import {
  projectContentSize,
  projectOutputSize,
  maximumExportWidthForProject,
  previewScaleFor,
} from '../src/utils/renderProject.ts';

const image = (id, extra = {}) => ({
  id,
  name: id,
  src: 'blob:test',
  width: 400,
  height: 600,
  cropTop: 0,
  cropBottom: 0,
  cropLeft: 0,
  cropRight: 0,
  ...extra,
});
test('unchanged projects compare equal so pointer cancellations do not add history', () => {
  const project = emptyProject();
  assert.equal(projectsEqual(project, structuredClone(project)), true);
  assert.equal(projectsEqual(project, { ...project, gap: 1 }), false);
});
test('history restores axis and settings with the matching geometry; new edit drops redo', () => {
  const initial = emptyProject();
  initial.images = [image('a'), image('b')];
  initial.overlaps = [80];
  let history = { entries: [structuredClone(initial)], index: 0 };
  const next = {
    ...initial,
    direction: 'horizontal',
    overlaps: [25],
    gap: 12,
    mockup: { ...initial.mockup, device: 'iphone16pro' },
  };
  history = pushProject(history, next);
  next.overlaps[0] = 999;
  assert.equal(history.entries[1].overlaps[0], 25);
  assert.equal(history.entries[0].direction, 'vertical');
  assert.equal(history.entries[0].overlaps[0], 80);
  assert.equal(history.entries[1].gap, 12);
  assert.equal(history.entries[1].mockup.device, 'iphone16pro');
  history = pushProject({ ...history, index: 0 }, { ...initial, gap: 4 });
  assert.equal(history.entries.length, 2);
  assert.equal(history.entries[1].direction, 'vertical');
});
test('a redaction is anchored in original pixels and follows crop, reorder, and source normalization', () => {
  const a = image('a'),
    b = image('b', { width: 200, height: 300 });
  const before = getStitchedLayout([a, b], [0], 0, 'vertical');
  const [mark] = anchorAnnotation(
    {
      id: 'm',
      type: 'blur',
      color: '#000000',
      strokeWidth: 0,
      x: 40,
      y: 680,
      width: 80,
      height: 60,
      blurType: 'pixel',
    },
    before.placements
  );
  assert.equal(mark.imageId, 'b');
  assert.equal(mark.x, 20);
  assert.equal(mark.y, 40);
  assert.equal(mark.width, 40);
  const cropped = { ...b, cropTop: 20 };
  const after = getStitchedLayout([cropped, a], [0], 0, 'vertical');
  const p = after.placements[0];
  const drawn = mapAnnotation(
    mark,
    p.scale,
    p.x - p.crop.left * p.scale,
    p.y - p.crop.top * p.scale
  );
  assert.equal(drawn.y, 20);
  assert.equal(drawn.x, 20);
  assert.equal(drawn.height, 30);
});
test('a mark crossing a seam is retained on both source images', () => {
  const layout = getStitchedLayout(
    [image('a'), image('b')],
    [0],
    0,
    'vertical'
  );
  const marks = anchorAnnotation(
    {
      id: 'm',
      type: 'rect',
      color: '#ff0000',
      strokeWidth: 3,
      x: 50,
      y: 580,
      width: 100,
      height: 80,
    },
    layout.placements
  );
  assert.deepEqual(
    marks.map((m) => m.imageId),
    ['a', 'b']
  );
  assert.equal(marks[1].y, -20);
});
test('layout uses visible height for horizontal normalization and includes gaps', () => {
  const layout = getStitchedLayout(
    [
      image('a', { cropTop: 100, cropBottom: 100 }),
      image('b', { width: 300, height: 200 }),
    ],
    [20],
    12,
    'horizontal'
  );
  assert.equal(layout.height, 400);
  assert.equal(layout.placements[1].scale, 2);
  assert.equal(layout.placements[1].x, 372);
  assert.equal(layout.width, 972);
});
test('stable edge suggestions exclude moving body and reject incomplete samples', () => {
  const w = 12,
    h = 100;
  const frames = [0, 1, 2].map((index) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const value = y < 10 || y >= 94 ? 90 : index * 90;
        data.set([value, value, value, 255], p);
      }
    return data;
  });
  assert.deepEqual(commonEdgeBands(frames, w, h), { top: 0.1, bottom: 0.06 });
  assert.deepEqual(commonEdgeBands([frames[0]], w, h), { top: 0, bottom: 0 });
});

test('mockup dimensions scale with preview rendering', () => {
  const config = {
    ...emptyProject().mockup,
    device: 'iphone16pro',
    borderWidth: 20,
    padding: 40,
    extendBottom: true,
  };
  const full = mockupOutputSize(1000, 2000, config);
  assert.deepEqual(mockupOutputSize(500, 1000, config, 0.5), {
    width: full.width / 2,
    height: full.height / 2,
  });
  const rotated = { ...config, rotation: 90 };
  const rotatedFull = mockupOutputSize(1000, 2000, rotated);
  assert.deepEqual(mockupOutputSize(500, 1000, rotated, 0.5), {
    width: rotatedFull.width / 2,
    height: rotatedFull.height / 2,
  });
});

test('standard and rotated frames are budgeted at their actual output dimensions', () => {
  const config = {
    ...emptyProject().mockup,
    device: 'iphone16pro',
    extendBottom: false,
  };
  const portrait = mockupOutputSize(12000, 1000, config);
  assert.ok(portrait.width * portrait.height > 32_000_000);
  const rotated = mockupOutputSize(12000, 1000, { ...config, rotation: 90 });
  assert.equal(rotated.width, 1116);
  assert.ok(rotated.height < 2400);
});

test('final output size includes export-width scaling, framing, and rotation', () => {
  const project = emptyProject();
  project.images = [image('a'), image('b')];
  project.overlaps = [100];
  project.exportConfig.width = 200;
  project.mockup = {
    ...project.mockup,
    device: 'iphone16pro',
    borderWidth: 10,
    padding: 20,
    extendBottom: true,
  };
  assert.deepEqual(projectContentSize(project), { width: 200, height: 550 });
  assert.deepEqual(projectOutputSize(project), { width: 260, height: 610 });
  assert.deepEqual(
    projectOutputSize({
      ...project,
      mockup: { ...project.mockup, rotation: 90 },
    }),
    { width: 610, height: 260 }
  );
  assert.deepEqual(
    projectOutputSize({
      ...project,
      mockup: { ...project.mockup, extendBottom: false },
    }),
    { width: 260, height: 494 }
  );
});

test('export recovery keeps the largest safe width instead of halving it', () => {
  const project = emptyProject();
  project.images = [image('tall', { width: 1080, height: 33996 })];
  assert.equal(maximumExportWidthForProject(project), 953);
  project.images = [image('tall', { width: 1080, height: 32043 })];
  assert.equal(maximumExportWidthForProject(project), 1011);
  project.images = [image('small', { width: 400, height: 600 })];
  assert.equal(maximumExportWidthForProject(project), 400);
});

test('long previews keep usable width while respecting preview budgets', () => {
  const scale = previewScaleFor(1080, 27383);
  assert.ok(Math.floor(1080 * scale) >= 640);
  assert.ok(1080 * 27383 * scale ** 2 <= 12_000_001);
  assert.ok(Math.max(1080, 27383) * scale <= 16_384);
});

test('fixed-bar detection bridges changing recording controls inside a stable band', () => {
  const width = 12;
  const height = 200;
  const topFrames = [0, 1, 2].map((frame) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      const changing = (y >= 10 && y < 106) || (y >= 107 && y < 110);
      for (let x = 0; x < width; x++) {
        const value = changing ? frame * 80 : 90;
        data.set([value, value, value, 255], (y * width + x) * 4);
      }
    }
    return data;
  });
  const bottomFrames = [0, 1, 2].map((frame) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const value = y < 140 ? frame * 80 : 90;
        data.set([value, value, value, 255], (y * width + x) * 4);
      }
    }
    return data;
  });
  assert.equal(commonEdgeBands(topFrames, width, height, 0.9).top, 0.9);
  assert.equal(commonEdgeBands(bottomFrames, width, height, 0.9).bottom, 60 / height);
});
