import assert from 'node:assert/strict';
import { spawnNpm, stopProcessTree } from './spawnNpm.mjs';
import { chromium } from 'playwright';

const server = spawnNpm(
  ['run', 'dev', '--', '--host', '127.0.0.1', '--port', '4177', '--strictPort'],
  { stdio: 'ignore', detached: true }
);
server.unref();
let browser;
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch('http://127.0.0.1:4177/')).ok) break;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  assert.ok((await fetch('http://127.0.0.1:4177/')).ok, 'alignment dev server ready');
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://127.0.0.1:4177/');

  const detection = await page.evaluate(async () => {
    const { detectCrossAxisShift, detectCrossAxisShiftAsync, detectOverlapByPhase } = await import('/src/utils/stitching.ts');
    const noise = (width, height, initialSeed) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      const pixels = context.createImageData(width, height);
      let seed = initialSeed;
      for (let i = 0; i < pixels.data.length; i += 4) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        pixels.data.set(
          [seed >>> 24, (seed >>> 16) & 255, (seed >>> 8) & 255, 255],
          i
        );
      }
      context.putImageData(pixels, 0, 0);
      return canvas;
    };
    const full = noise(900, 3000, 0x12345678);
    const horizontalFull = noise(3700, 900, 0x87654321);
    const crop = (source, x, y, width, height) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(source, x, y, width, height, 0, 0, width, height);
      return canvas;
    };
    const verticalA = crop(full, 100, 0, 400, 2400);
    const verticalB = crop(full, 117, 1300, 400, 2400);
    const horizontalA = crop(horizontalFull, 0, 100, 2400, 400);
    const horizontalB = crop(horizontalFull, 1300, 117, 2400, 400);
    const visibleA = crop(full, 110, 0, 400, 2400);
    const visibleB = crop(verticalB, 0, 0, 400, 2400);
    const mixedFull = noise(400, 2600, 0x13579bdf);
    const mixedA = document.createElement('canvas');
    mixedA.width = 800;
    mixedA.height = 4800;
    mixedA.getContext('2d').drawImage(mixedFull, 0, 0, 400, 2400, 0, 0, 800, 4800);
    const mixedB = crop(mixedFull, 0, 1400, 400, 1200);
    const mismatchA = crop(full, 40, 0, 401, 1600);
    const mismatchB = crop(full, 40, 801, 400, 1600);
    const abortController = new AbortController();
    abortController.abort();
    let abortRejected = false;
    try {
      await detectCrossAxisShiftAsync(
        mismatchA, mismatchB, 800, 'vertical', 0, 0,
        undefined, undefined, abortController.signal
      );
    } catch (error) {
      abortRejected = error.name === 'AbortError';
    }
    return {
      vertical: detectCrossAxisShift(verticalA, verticalB, 1100, 'vertical'),
      horizontal: detectCrossAxisShift(horizontalA, horizontalB, 1100, 'horizontal'),
      visible: detectCrossAxisShift(visibleA, visibleB, 1100, 'vertical', 10, 0),
      widthMismatch: detectCrossAxisShift(
        mismatchA, mismatchB, 800, 'vertical', 0, 0,
        { width: 401, height: 1600 }, { width: 400, height: 1600 }
      ),
      mixedCross: detectCrossAxisShift(
        mixedA, mixedB, 1000, 'vertical', 0, 0,
        { width: 800, height: 4800 }, { width: 400, height: 2600 }
      ),
      asyncVertical: await detectCrossAxisShiftAsync(verticalA, verticalB, 1100, 'vertical'),
      asyncHorizontal: await detectCrossAxisShiftAsync(horizontalA, horizontalB, 1100, 'horizontal'),
      asyncVisible: await detectCrossAxisShiftAsync(visibleA, visibleB, 1100, 'vertical', 10, 0),
      asyncWidthMismatch: await detectCrossAxisShiftAsync(
        mismatchA, mismatchB, 800, 'vertical', 0, 0,
        { width: 401, height: 1600 }, { width: 400, height: 1600 }
      ),
      abortRejected,
      mixedPhase: detectOverlapByPhase(mixedA, mixedB, 1, 'vertical'),
      croppedPhase: detectOverlapByPhase(mismatchA, mismatchB, 1, 'vertical'),
    };
  });
  for (const axis of ['vertical', 'horizontal']) {
    assert.equal(detection[axis].confidence !== 'low', true, `${axis} shift must be accepted`);
    assert.ok(
      Math.abs(detection[axis].shift + 17) <= 2,
      `${axis} shift must recover source translation: ${JSON.stringify(detection[axis])}`
    );
  }
  assert.ok(
    Math.abs(detection.visible.shift + 17) <= 2,
    `visible crops must be converted back to source coordinates: ${JSON.stringify(detection.visible)}`
  );
  for (const key of ['widthMismatch', 'asyncWidthMismatch', 'mixedCross']) {
    assert.equal(detection[key].confidence !== 'low', true, `${key} shift must be accepted`);
    assert.ok(
      Math.abs(detection[key].shift) <= 1,
      `${key} must not invent translation from source scaling: ${JSON.stringify(detection[key])}`
    );
  }
  for (const axis of ['asyncVertical', 'asyncHorizontal']) {
    assert.equal(detection[axis].confidence !== 'low', true, `${axis} worker shift must be accepted`);
    assert.ok(
      Math.abs(detection[axis].shift + 17) <= 2,
      `${axis} worker must recover source translation: ${JSON.stringify(detection[axis])}`
    );
  }
  assert.ok(
    Math.abs(detection.asyncVisible.shift + 17) <= 2,
    `worker must preserve source crop offsets: ${JSON.stringify(detection.asyncVisible)}`
  );
  assert.equal(detection.abortRejected, true, 'worker alignment must honor cancellation');
  assert.equal(detection.mixedPhase.uncertain, false, 'mixed-resolution phase fallback must be accepted');
  assert.ok(
    Math.abs(detection.mixedPhase.overlap - 1000) <= 3,
    `mixed-resolution phase overlap must normalize to target pixels: ${JSON.stringify(detection.mixedPhase)}`
  );
  assert.equal(detection.croppedPhase.uncertain, false, 'same-resolution cropped phase overlap must be accepted');
  assert.ok(
    Math.abs(detection.croppedPhase.overlap - 800) <= 3,
    `crop width differences must not be mistaken for resolution scaling: ${JSON.stringify(detection.croppedPhase)}`
  );

  const files = await page.evaluate(() => {
    const full = document.createElement('canvas');
    full.width = 500;
    full.height = 2500;
    const ctx = full.getContext('2d');
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, full.width, full.height);
    let seed = 0x87654321;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 700; i++) {
      const x = 8 + random() * 450;
      const y = random() * full.height;
      const width = 10 + random() * 130;
      const height = 3 + random() * 24;
      ctx.fillStyle = `hsl(${Math.floor(random() * 360)} 42% ${78 + random() * 14}%)`;
      ctx.fillRect(x, y, width, height);
      if (i % 2 === 0) {
        ctx.fillStyle = '#334155';
        ctx.fillRect(x, y + height + 2, width * (0.35 + random() * 0.6), 2);
      }
    }
    window.__alignmentSource = full;
    const make = (x, y, width, height) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(full, x, y, width, height, 0, 0, width, height);
      return canvas.toDataURL('image/png').split(',')[1];
    };
    return [make(40, 0, 401, 1600), make(40, 801, 400, 1600)];
  });
  await page.locator('input[type=file][accept^="image/"]').setInputFiles(
    files.map((data, index) => ({
      name: `${index + 1}.png`,
      mimeType: 'image/png',
      buffer: Buffer.from(data, 'base64'),
    }))
  );
  await page.locator('.workspace-canvas canvas').waitFor({ timeout: 30000 });
  await page.locator('.workspace-processing').waitFor({ state: 'hidden', timeout: 30000 });

  let state;
  for (let i = 0; i < 60; i++) {
    state = await page.evaluate(async () => {
      const { loadDraft } = await import('/src/utils/drafts.ts');
      const draft = await loadDraft();
      if (draft) for (const image of draft.project.images) URL.revokeObjectURL(image.src);
      return draft?.project ?? null;
    });
    if (state?.images.length === 2 && state.overlaps.length === 1) break;
    await page.waitForTimeout(100);
  }
  assert.ok(state?.images.length === 2, 'aligned project must be persisted');
  assert.ok(
    Math.abs(state.overlaps[0] - 800) <= 5,
    `automatic overlap must stay within source scaling tolerance: ${state.overlaps[0]}`
  );
  assert.deepEqual(
    state.images.map((image) => [image.cropLeft, image.cropRight]),
    [[0, 1], [0, 0]],
    'automatic width alignment must crop, not rescale, mismatched screenshots'
  );

  const rendered = await page.evaluate(async () => {
    const { loadDraft } = await import('/src/utils/drafts.ts');
    const { getStitchedLayout } = await import('/src/utils/imageState.ts');
    const { renderProject } = await import('/src/utils/renderProject.ts');
    const draft = await loadDraft();
    if (!draft) throw new Error('missing draft');
    const layout = getStitchedLayout(
      draft.project.images,
      draft.project.overlaps,
      draft.project.gap,
      draft.project.direction
    );
    const output = await renderProject(draft.project);
    const compareBand = (outputY, sourceY) => {
      const actual = output.getContext('2d').getImageData(0, outputY, 400, 700).data;
      const expected = window.__alignmentSource
        .getContext('2d')
        .getImageData(40, sourceY, 400, 700).data;
      let different = 0;
      for (let i = 0; i < actual.length; i++)
        if (actual[i] !== expected[i]) different++;
      return different;
    };
    const differentTop = compareBand(0, 0);
    const differentBottom = compareBand(
      output.height - 700,
      801 + output.height - 700 - layout.placements[1].y
    );
    for (const image of draft.project.images) URL.revokeObjectURL(image.src);
    return {
      width: layout.width,
      height: layout.height,
      scales: layout.placements.map((placement) => placement.scale),
      output: [output.width, output.height],
      differentTop,
      differentBottom,
    };
  });
  assert.equal(rendered.width, 400);
  assert.deepEqual(rendered.output, [400, rendered.height]);
  assert.deepEqual(rendered.scales, [1, 1], 'aligned screenshots must render at native scale');
  assert.equal(rendered.differentTop, 0, 'aligned top band must match source pixels');
  assert.equal(rendered.differentBottom, 0, 'aligned bottom band must match source pixels');
  assert.deepEqual(errors, [], 'alignment flow must not produce uncaught errors');
  console.log('PASS: automatic cross-axis detection, crop alignment, and native-scale rendering');
} finally {
  await browser?.close();
  stopProcessTree(server.pid);
}
