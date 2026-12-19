import type { EditorProject } from './project';
import { getStitchedLayout } from './imageState.ts';
import { drawAnchoredAnnotations, mapAnnotation } from './annotations.ts';
import { loadImage } from './stitching.ts';
import { drawStatusBar } from './statusBar.ts';
import { drawMockup, mockupOutputSize } from './mockup.ts';
import { drawWatermark } from './watermark.ts';

export const MAX_RENDER_PIXELS = 32_000_000;
export const MAX_RENDER_EDGE = 30_000;
export const MAX_PREVIEW_PIXELS = 12_000_000;
export const MAX_PREVIEW_LONG_EDGE = 16_384;
export function assertCanvasBudget(width: number, height: number) {
  if (
    width > MAX_RENDER_EDGE ||
    height > MAX_RENDER_EDGE ||
    width * height > MAX_RENDER_PIXELS
  )
    throw new Error('成品尺寸过大，请减小导出宽度或分段导出。');
}
export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted)
    throw new DOMException('操作已取消', 'AbortError');
}
export interface RenderOptions {
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number) => void;
}
/** Pure final composition. Editing guides, hover marks and tool state never enter this renderer. */
export async function renderProject(
  project: EditorProject,
  region?: { y: number; height: number; padded?: boolean },
  options: RenderOptions = {}
): Promise<HTMLCanvasElement> {
  throwIfAborted(options.signal);
  const layout = getStitchedLayout(
    project.images,
    project.overlaps,
    project.gap,
    project.direction
  );
  const requested = project.exportConfig.width || layout.width;
  const ratio = Math.min(1, requested / layout.width);
  if (region && project.mockup.device !== 'none')
    throw new Error('超长套壳请减小导出宽度后导出');
  if (region && !region.padded) {
    const fullHeight = Math.max(1, Math.floor(layout.height * ratio));
    if (
      !Number.isInteger(region.y) ||
      !Number.isInteger(region.height) ||
      region.y < 0 ||
      region.height < 1 ||
      region.y + region.height > fullHeight
    )
      throw new Error('分段导出范围无效');
    // Include neighboring pixels so blur and mosaic kernels match full-image rendering at tile boundaries.
    const start = Math.max(0, region.y - 64),
      end = Math.min(fullHeight, region.y + region.height + 64);
    const buffer = await renderProject(
      project,
      {
        y: start,
        height: end - start,
        padded: true,
      },
      options
    );
    const tile = document.createElement('canvas');
    tile.width = buffer.width;
    tile.height = region.height;
    tile
      .getContext('2d')!
      .drawImage(
        buffer,
        0,
        region.y - start,
        tile.width,
        tile.height,
        0,
        0,
        tile.width,
        tile.height
      );
    buffer.width = buffer.height = 0;
    return tile;
  }
  const offset = region?.y ?? 0;
  const outputHeight =
    region?.height ?? Math.max(1, Math.floor(layout.height * ratio));
  assertCanvasBudget(Math.ceil(layout.width * ratio), outputHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(layout.width * ratio));
  canvas.height = outputHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建成品画布');
  ctx.fillStyle = '#0f0f12';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(0, -offset);
  ctx.scale(ratio, ratio);
  for (let index = 0; index < layout.placements.length; index++) {
    const pos = layout.placements[index];
    if (
      (pos.y + pos.height) * ratio < offset ||
      pos.y * ratio > offset + outputHeight
    )
      continue;
    throwIfAborted(options.signal);
    const source = await loadImage(pos.image.src, options.signal);
    throwIfAborted(options.signal);
    ctx.drawImage(
      source,
      pos.crop.left,
      pos.crop.top,
      pos.crop.width,
      pos.crop.height,
      pos.x,
      pos.y,
      pos.width,
      pos.height
    );
    // Release this decoded image before loading another one.
    source.src = '';
    options.onProgress?.(index + 1, layout.placements.length);
  }
  if (project.statusBar.enabled && project.direction === 'vertical')
    drawStatusBar(
      ctx,
      layout.width,
      Math.round(layout.width * 0.05),
      project.statusBar
    );
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.translate(0, -offset);
  drawAnchoredAnnotations(
    ctx,
    project.annotations.map((a) =>
      a.imageId ? a : mapAnnotation(a, ratio, 0, 0)
    ),
    layout.placements.map((p) => ({
      ...p,
      x: p.x * ratio,
      y: p.y * ratio,
      width: p.width * ratio,
      height: p.height * ratio,
      scale: p.scale * ratio,
    }))
  );
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  let final = canvas;
  if (project.mockup.device !== 'none') {
    throwIfAborted(options.signal);
    const size = mockupOutputSize(canvas.width, canvas.height, project.mockup);
    assertCanvasBudget(size.width, size.height);
    final = document.createElement('canvas');
    drawMockup(final, canvas, project.mockup);
  }
  throwIfAborted(options.signal);
  drawWatermark(
    final,
    project.watermark,
    region
      ? {
          width: canvas.width,
          height: Math.floor(layout.height * ratio),
          y: offset,
        }
      : undefined
  );
  return final;
}

export function projectContentSize(project: EditorProject) {
  const layout = getStitchedLayout(
    project.images,
    project.overlaps,
    project.gap,
    project.direction
  );
  const ratio = Math.min(
    1,
    (project.exportConfig.width || layout.width) / layout.width
  );
  return {
    width: Math.max(1, Math.floor(layout.width * ratio)),
    height: Math.max(1, Math.floor(layout.height * ratio)),
  };
}

/** Final encoded pixel dimensions, including export-width scaling and device framing. */
export function projectOutputSize(project: EditorProject) {
  const content = projectContentSize(project);
  return mockupOutputSize(content.width, content.height, project.mockup);
}

export async function exportSource(
  project: EditorProject,
  options: RenderOptions = {}
) {
  throwIfAborted(options.signal);
  const contentSize = projectContentSize(project);
  const outputSize = projectOutputSize(project);
  if (project.mockup.device !== 'none') {
    assertCanvasBudget(outputSize.width, outputSize.height);
    const canvas = await renderProject(project, undefined, options);
    return {
      width: canvas.width,
      height: canvas.height,
      tile: async (y: number, height: number) => {
        throwIfAborted(options.signal);
        const tile = document.createElement('canvas');
        tile.width = canvas.width;
        tile.height = height;
        tile
          .getContext('2d')!
          .drawImage(
            canvas,
            0,
            y,
            canvas.width,
            height,
            0,
            0,
            canvas.width,
            height
          );
        return tile;
      },
    };
  }
  if (
    contentSize.width * contentSize.height <= MAX_RENDER_PIXELS &&
    Math.max(contentSize.width, contentSize.height) <= MAX_RENDER_EDGE
  ) {
    const canvas = await renderProject(project, undefined, options);
    return {
      width: canvas.width,
      height: canvas.height,
      tile: async (y: number, height: number) => {
        throwIfAborted(options.signal);
        const tile = document.createElement('canvas');
        tile.width = canvas.width;
        tile.height = height;
        tile
          .getContext('2d')!
          .drawImage(
            canvas,
            0,
            y,
            canvas.width,
            height,
            0,
            0,
            canvas.width,
            height
          );
        return tile;
      },
    };
  }
  return {
    ...contentSize,
    tile: (y: number, height: number) =>
      renderProject(project, { y, height }, options),
  };
}

/** Bound preview memory independently from export resolution. */
export function previewScaleFor(width: number, height: number) {
  return Math.min(
    1,
    Math.sqrt(MAX_PREVIEW_PIXELS / Math.max(1, width * height)),
    MAX_PREVIEW_LONG_EDGE / Math.max(1, width, height)
  );
}

/** Largest export width that satisfies both pixel and edge limits, including mockup framing. */
export function maximumExportWidthForProject(project: EditorProject): number {
  const layout = getStitchedLayout(
    project.images,
    project.overlaps,
    project.gap,
    project.direction
  );
  let low = 1;
  let high = Math.max(1, layout.width);
  let best = 0;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const size = projectOutputSize({
      ...project,
      exportConfig: { ...project.exportConfig, width: middle },
    });
    if (
      size.width <= MAX_RENDER_EDGE &&
      size.height <= MAX_RENDER_EDGE &&
      size.width * size.height <= MAX_RENDER_PIXELS
    ) {
      best = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return best;
}
