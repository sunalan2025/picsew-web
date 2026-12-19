import test from 'node:test';
import assert from 'node:assert/strict';
import { selectVideoFramesWithinBudget } from '../src/utils/videoFrames.ts';

const frame = (id, pixels) => ({
  id,
  width: pixels,
  height: 1,
});

test('keeps the largest prefix that fits the project pixel budget', () => {
  const frames = [frame('a', 30_000_000), frame('b', 30_000_000), frame('c', 30_000_000)];
  const result = selectVideoFramesWithinBudget(frames, 40, 10_000_000, 80_000_000);
  assert.deepEqual(result.accepted.map((item) => item.id), ['a', 'b']);
  assert.deepEqual(result.rejected.map((item) => item.id), ['c']);
});

test('also enforces the remaining screenshot count', () => {
  const frames = [frame('a', 10), frame('b', 10), frame('c', 10)];
  const result = selectVideoFramesWithinBudget(frames, 2, 0);
  assert.deepEqual(result.accepted.map((item) => item.id), ['a', 'b']);
  assert.deepEqual(result.rejected.map((item) => item.id), ['c']);
});

test('accepts a frame that exactly reaches the budget', () => {
  const frames = [frame('a', 80_000_000), frame('b', 1)];
  const result = selectVideoFramesWithinBudget(frames, 40, 0, 80_000_000);
  assert.deepEqual(result.accepted.map((item) => item.id), ['a']);
  assert.deepEqual(result.rejected.map((item) => item.id), ['b']);
});

test('allows a full 32-frame phone recording without dropping the final frame', () => {
  const frames = Array.from({ length: 32 }, (_, index) => ({
    id: String(index),
    width: 1080,
    height: 2376,
  }));
  const result = selectVideoFramesWithinBudget(frames, 40, 0);
  assert.equal(result.accepted.length, 32);
  assert.deepEqual(result.rejected, []);
});

test('returns no frames when the remaining budget cannot fit one', () => {
  const frames = [frame('a', 11_000_000)];
  const result = selectVideoFramesWithinBudget(frames, 40, 70_000_000, 80_000_000);
  assert.deepEqual(result.accepted, []);
  assert.deepEqual(result.rejected, frames);
});
