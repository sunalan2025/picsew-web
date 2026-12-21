import assert from 'node:assert/strict';
import { spawnNpm, stopProcessTree } from './spawnNpm.mjs';
import { chromium } from 'playwright';
const servers = [
  spawnNpm(
    [
      'run',
      'dev',
      '--',
      '--host',
      '127.0.0.1',
      '--port',
      '4175',
      '--strictPort',
    ],
    { stdio: 'ignore', detached: true }
  ),
  spawnNpm(
    [
      'run',
      'preview',
      '--',
      '--host',
      '127.0.0.1',
      '--port',
      '4176',
      '--strictPort',
    ],
    { stdio: 'ignore', detached: true }
  ),
];
for (const server of servers) server.unref();
let browser;
async function download(page, button) {
  const event = page.waitForEvent('download');
  await button.click();
  const stream = await (await event).createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}
async function waitForDraftImages(page, expected) {
  let actual;
  for (let i = 0; i < 40; i++) {
    actual = await page.evaluate(async () => {
      const { loadDraft } = await import('/src/utils/drafts.ts');
      const draft = await loadDraft();
      if (draft)
        for (const image of draft.project.images)
          URL.revokeObjectURL(image.src);
      return draft?.project.images.length ?? 0;
    });
    if (actual === expected) return;
    await page.waitForTimeout(100);
  }
  assert.equal(
    actual,
    expected,
    'persisted draft must match the current images'
  );
}
try {
  for (const port of [4175, 4176]) {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/`)).ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 300));
    }
    assert.ok(ready, `server ${port} ready`);
  }
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  });
  const context = await browser.newContext({
    viewport: { width: 1340, height: 900 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:4175/');
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const checks = await page.evaluate(async () => {
    const { detectOverlapDetailed, detectOverlapAsync, detectOverlapVariantMatches, detectOverlapByPhase } =
      await import('/src/utils/stitching.ts');
    const { emptyProject } = await import('/src/utils/project.ts');
    const { renderProject, previewScaleFor, maximumExportWidthForProject } =
      await import('/src/utils/renderProject.ts');
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 1000;
    const ctx = c.getContext('2d');
    const pixels = ctx.createImageData(400, 1000);
    let seed = 37;
    for (let i = 0; i < pixels.data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      pixels.data.set(
        [seed >>> 24, (seed >>> 16) & 255, (seed >>> 8) & 255, 255],
        i
      );
    }
    ctx.putImageData(pixels, 0, 0);
    const a = document.createElement('canvas');
    a.width = 400;
    a.height = 600;
    a.getContext('2d').drawImage(c, 0, 0, 400, 600, 0, 0, 400, 600);
    const b = document.createElement('canvas');
    b.width = 200;
    b.height = 300;
    b.getContext('2d').drawImage(c, 0, 300, 400, 600, 0, 0, 200, 300);
    const match = detectOverlapDetailed(a, b),
      worker = await detectOverlapAsync(a, b);
    const variantCount = detectOverlapVariantMatches(a, b).length;
    const phaseWidth = 420,
      phaseHeight = 2400,
      phaseOffset = 1300,
      phaseExpected = phaseHeight - phaseOffset;
    const phaseFull = document.createElement('canvas');
    phaseFull.width = phaseWidth;
    phaseFull.height = phaseHeight + phaseOffset;
    const phaseContext = phaseFull.getContext('2d');
    phaseContext.fillStyle = '#f8fafc';
    phaseContext.fillRect(0, 0, phaseFull.width, phaseFull.height);
    let phaseSeed = 0x9e3779b9;
    const phaseRandom = () => {
      phaseSeed = (Math.imul(phaseSeed, 1664525) + 1013904223) >>> 0;
      return phaseSeed / 4294967296;
    };
    for (let i = 0; i < 420; i++) {
      const x = 20 + phaseRandom() * 360,
        y = phaseRandom() * phaseFull.height,
        width = 12 + phaseRandom() * 120,
        height = 4 + phaseRandom() * 26;
      phaseContext.fillStyle = `hsl(${Math.floor(phaseRandom() * 360)} 45% ${82 + phaseRandom() * 12}%)`;
      phaseContext.fillRect(x, y, width, height);
      if (i % 3 === 0) {
        phaseContext.fillStyle = '#334155';
        phaseContext.fillRect(
          x,
          y + height + 3,
          width * (0.4 + phaseRandom() * 0.6),
          2
        );
      }
    }
    const phaseCrop = (y) => {
      const canvas = document.createElement('canvas');
      canvas.width = phaseWidth;
      canvas.height = phaseHeight;
      canvas
        .getContext('2d')
        .drawImage(
          phaseFull,
          0,
          y,
          phaseWidth,
          phaseHeight,
          0,
          0,
          phaseWidth,
          phaseHeight
        );
      return canvas;
    };
    const phaseA = phaseCrop(0),
      phaseB = phaseCrop(phaseOffset);
    const phaseMatch = detectOverlapByPhase(phaseA, phaseB, 1, 'vertical'),
      phaseDetailed = detectOverlapDetailed(phaseA, phaseB, 1, 'vertical'),
      phaseWorker = await detectOverlapAsync(phaseA, phaseB, 1, 'vertical');
    const budgetProject = emptyProject();
    budgetProject.images = [{
      id: 'budget', name: 'budget', src: '', width: 1080, height: 33996,
      cropTop: 0, cropBottom: 0, cropLeft: 0, cropRight: 0,
    }];
    const maxExportWidth = maximumExportWidthForProject(budgetProject);
    const p = emptyProject();
    p.images = [
      {
        id: 'a',
        name: 'a',
        src: a.toDataURL(),
        width: 400,
        height: 600,
        cropTop: 0,
        cropBottom: 0,
        cropLeft: 0,
        cropRight: 0,
      },
    ];
    p.annotations = [
      {
        id: 'mask',
        imageId: 'a',
        type: 'blur',
        color: '#000000',
        strokeWidth: 0,
        x: 50,
        y: 190,
        width: 80,
        height: 80,
        blurType: 'pixel',
      },
    ];
    p.watermark = {
      ...p.watermark,
      enabled: true,
      text: 'Local',
      repeat: true,
    };
    const full = await renderProject(p),
      tile = await renderProject(p, { y: 200, height: 200 });
    const abort = new AbortController();
    abort.abort();
    let renderAborted = false;
    try {
      await renderProject(p, undefined, { signal: abort.signal });
    } catch (error) {
      renderAborted = error.name === 'AbortError';
    }
    let workerAborted = false;
    try {
      await detectOverlapAsync(a, b, 1, 'vertical', abort.signal);
    } catch (error) {
      workerAborted = error.name === 'AbortError';
    }
    const expected = full.getContext('2d').getImageData(0, 200, 400, 200).data,
      actual = tile.getContext('2d').getImageData(0, 0, 400, 200).data;
    const files = [a.toDataURL().split(',')[1], b.toDataURL().split(',')[1]];
    return {
      match,
      worker,
      variantCount,
      phaseExpected,
      phaseMatch,
      phaseDetailed,
      phaseWorker,
      maxExportWidth,
      tileParity: expected.every((v, i) => actual[i] === v),
      renderAborted,
      workerAborted,
      previewScale: previewScaleFor(3000, 100000),
      files,
    };
  });
  assert.equal(
    checks.match.overlap,
    150,
    'matching must normalize both axes for mixed resolutions'
  );
  assert.deepEqual(
    checks.worker,
    checks.match,
    'worker and synchronous matcher agree'
  );
  assert.equal(checks.variantCount, 3, 'matcher must compare three independent sampling views');
  assert.equal(checks.phaseMatch.uncertain, false, 'global phase fallback must accept a unique 2D layout');
  assert.ok(
    Math.abs(checks.phaseMatch.overlap - checks.phaseExpected) <= 3,
    `phase fallback must recover the known overlap: ${JSON.stringify(checks.phaseMatch)}`
  );
  assert.deepEqual(
    checks.phaseWorker,
    checks.phaseDetailed,
    'worker and synchronous phase fallback agree'
  );
  assert.equal(checks.maxExportWidth, 953, 'size recovery must keep the largest safe export width');
  assert.ok(
    checks.tileParity,
    'tiled render and watermark match the full composition'
  );
  assert.equal(checks.renderAborted, true, 'an aborted render must not produce a canvas');
  assert.equal(checks.workerAborted, true, 'an aborted seam match must reject promptly');
  assert.ok(
    3000 * 100000 * checks.previewScale ** 2 <= 12_000_001,
    'preview respects memory budget'
  );
  assert.ok(
    100000 * checks.previewScale <= 16_384,
    'preview respects the long-edge budget'
  );
  console.log(
    'PASS: normalized matching, worker parity, bounded preview, tiled watermark parity'
  );
  const video = await page.evaluate(async () => {
    const { extractVideoFrames } = await import('/src/utils/videoFrames.ts');
    const blob = await (await fetch('/tests/fixtures/recording.webm')).blob();
    const file = new File([blob], 'recording.webm', { type: 'video/webm' });
    const progress = [];
    const result = await extractVideoFrames(
      file,
      8,
      new AbortController().signal,
      (n, total) => progress.push([n, total]),
      { start: 0.4, end: 1.4 }
    );
    const repeat = await extractVideoFrames(
      file,
      8,
      new AbortController().signal,
      () => {},
      { start: 0.4, end: 1.4 }
    );
    const frame = await extractVideoFrames(
      file,
      1,
      new AbortController().signal,
      () => {},
      { singleFrameTime: 1.2 }
    );
    const controller = new AbortController();
    controller.abort();
    let aborted = false;
    try {
      await extractVideoFrames(file, 2, controller.signal, () => {});
    } catch (e) {
      aborted = e.name === 'AbortError';
    }
    const frameHashes = async (frames) => Promise.all(
      frames.map(async (image) => {
        const bytes = await (await fetch(image.src)).arrayBuffer();
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        return Array.from(new Uint8Array(digest), (byte) =>
          byte.toString(16).padStart(2, '0')
        ).join('');
      })
    );
    const times = result.images.map((image) => image.videoTime),
      repeatTimes = repeat.images.map((image) => image.videoTime),
      hashes = await frameHashes(result.images),
      repeatHashes = await frameHashes(repeat.images),
      single = frame.images.map((image) => image.videoTime);
    for (const image of [...result.images, ...repeat.images, ...frame.images])
      URL.revokeObjectURL(image.src);
    return {
      times,
      repeatTimes,
      hashes,
      repeatHashes,
      considered: result.considered,
      repeatConsidered: repeat.considered,
      fixedBars: result.fixedBars,
      single,
      aborted,
      progress: progress.length,
    };
  });
  assert.ok(
    video.times.length > 0 && video.times.every((t) => t >= 0.4 && t <= 1.4)
  );
  assert.deepEqual(video.single, [1.2]);
  assert.deepEqual(video.repeatTimes, video.times, 'repeated video extraction must select the same frames');
  assert.deepEqual(video.repeatHashes, video.hashes, 'repeated video extraction must decode identical frame pixels');
  assert.equal(video.repeatConsidered, video.considered, 'repeated video extraction must inspect the same intervals');
  assert.ok(video.fixedBars && Number.isFinite(video.fixedBars.top) && Number.isFinite(video.fixedBars.bottom));
  assert.ok(video.aborted && video.progress > 0);
  console.log(
    'PASS: real WebM decoding, selected interval, exact supplemental frame, cancellation'
  );

  const adaptiveVideo = await page.evaluate(async () => {
    const { extractVideoFrames } = await import('/src/utils/videoFrames.ts');
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 480;
    const context = canvas.getContext('2d');
    const draw = (offset) => {
      context.fillStyle = '#f8fafc';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.font = '16px sans-serif';
      for (let line = 0; line < 120; line++) {
        const y = line * 26 - offset;
        if (y < -30 || y > canvas.height + 30) continue;
        context.fillStyle = line % 3 === 0 ? '#2563eb' : '#0f172a';
        context.fillText(
          `LINE ${line + 1}  E = mc²  Δ = L₂ - L₁  (${(line * 17) % 97})`,
          18,
          y
        );
      }
    };
    draw(0);
    const stream = canvas.captureStream(30);
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
      ? 'video/webm;codecs=vp8'
      : 'video/webm';
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 2_000_000,
    });
    const chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    const stopped = new Promise((resolve) => {
      recorder.onstop = resolve;
    });
    recorder.start();
    const started = performance.now();
    const timer = setInterval(
      () => draw(((performance.now() - started) / 1000) * 1800),
      33
    );
    await new Promise((resolve) => setTimeout(resolve, 1500));
    clearInterval(timer);
    recorder.stop();
    await stopped;
    stream.getTracks().forEach((track) => track.stop());
    const blob = new Blob(chunks, { type: 'video/webm' });
    const file = new File([blob], 'fast-scroll.webm', { type: 'video/webm' });
    const run = async () => {
      const result = await extractVideoFrames(
        file,
        20,
        new AbortController().signal,
        () => {},
        { start: 0, end: 1.0 }
      );
      const summary = {
        times: result.images.map((image) => image.videoTime),
        considered: result.considered,
        refinements: result.refinements,
        uncertain: result.uncertainTransitions,
      };
      for (const image of result.images) URL.revokeObjectURL(image.src);
      return summary;
    };
    return { first: await run(), repeat: await run() };
  });
  assert.ok(
    adaptiveVideo.first.refinements > 0,
    `fast scrolling must insert adaptive midpoint samples: ${JSON.stringify(adaptiveVideo.first)}`
  );
  assert.ok(
    adaptiveVideo.first.considered > 6,
    'adaptive extraction must inspect more than the coarse 0.25s scan'
  );
  assert.ok(adaptiveVideo.first.times.length > 1, 'fast scrolling must retain multiple frames');
  assert.ok(
    adaptiveVideo.first.times.every(
      (time, index) => index === 0 || time > adaptiveVideo.first.times[index - 1]
    ),
    'adaptive sample times must stay strictly ordered'
  );
  assert.deepEqual(
    adaptiveVideo.repeat,
    adaptiveVideo.first,
    'adaptive extraction must select the same samples on repeated runs'
  );
  console.log('PASS: fast scrolling triggers deterministic adaptive midpoint refinement');

  await page.setViewportSize({ width: 1024, height: 768 });
  await page
    .locator('input[type=file][accept^="video/"]')
    .setInputFiles('tests/fixtures/recording.webm');
  await page.locator('video').waitFor({ state: 'visible' });
  await page.waitForFunction(() => {
    const video = document.querySelector('video');
    return video && Number.isFinite(video.duration) && video.duration > 0;
  });
  const welcomeScroll = await page.locator('.workspace-welcome').evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    overflowY: getComputedStyle(element).overflowY,
  }));
  assert.ok(
    welcomeScroll.scrollHeight > welcomeScroll.clientHeight,
    'expanded video preview must make the welcome area scrollable'
  );
  assert.equal(welcomeScroll.overflowY, 'auto');
  await page.locator('.workspace-welcome').evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  const lowerGeometry = await page.evaluate(() => {
    const upload = document.querySelector('.workspace-import-card div[role="button"]');
    const dock = document.querySelector('.workspace-dock');
    if (!upload || !dock) return null;
    return {
      uploadBottom: upload.getBoundingClientRect().bottom,
      dockTop: dock.getBoundingClientRect().top,
    };
  });
  assert.ok(
    lowerGeometry && lowerGeometry.uploadBottom <= lowerGeometry.dockTop + 1,
    'scrolling must reveal the upload controls above the fixed tool dock'
  );
  for (const helper of [
    '轻松拼接每一张截图',
    '按阅读顺序选择截图，保留相邻截图的重复内容',
    '按顺序添加截图，系统自动拼接。检查后点“快速保存”，不需要先调参数。',
    '图片仅在当前设备处理，不会上传到服务器',
    'PNG / JPEG / WebP / GIF · 最多 50 张',
  ]) {
    assert.equal(await page.getByText(helper, { exact: true }).count(), 0, `${helper} should not clutter the workspace`);
  }
  await page.getByRole('button', { name: '关闭预览', exact: true }).click();
  await page.setViewportSize({ width: 1340, height: 900 });
  console.log('PASS: expanded video preview scrolls and helper copy stays out of the workspace');

  // Use solid images to keep automatic overlap uncertain and geometry deterministic.
  const files = await page.evaluate(() =>
    [
      [400, 600, '#ef4444'],
      [200, 300, '#2563eb'],
    ].map(([w, h, color]) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, w, h);
      return c.toDataURL().split(',')[1];
    })
  );
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(
      files.map((data, i) => ({
        name: `${i + 1}.png`,
        mimeType: 'image/png',
        buffer: Buffer.from(data, 'base64'),
      }))
    );
  const canvas = page.locator('.workspace-canvas canvas');
  await canvas.waitFor();
  const dock = page.getByRole('navigation', { name: '主要工具' });
  await dock.getByRole('button', { name: '素材', exact: true }).click();
  const originalOrder = await page
    .locator('[data-picsew-image-id]')
    .evaluateAll((nodes) => nodes.map((node) => node.dataset.picsewImageId));
  await page.getByRole('button', { name: '一键倒序', exact: true }).click();
  await page.waitForFunction(
    (ids) =>
      JSON.stringify(
        Array.from(
          document.querySelectorAll('[data-picsew-image-id]'),
          (node) => node.dataset.picsewImageId
        )
      ) === JSON.stringify(ids),
    [...originalOrder].reverse()
  );
  await page.keyboard.press('Control+z');
  await page.waitForFunction(
    (ids) =>
      JSON.stringify(
        Array.from(
          document.querySelectorAll('[data-picsew-image-id]'),
          (node) => node.dataset.picsewImageId
        )
      ) === JSON.stringify(ids),
    originalOrder
  );
  console.log('PASS: reverse screenshot order as one undoable project change');
  await dock.getByRole('button', { name: '拼接', exact: true }).click();
  await page.locator('#overlap-0').focus();
  await page.locator('#overlap-0').press('ArrowRight');
  await page.locator('#overlap-0').press('Tab');
  await page.getByRole('button', { name: '水平拼接', exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('.workspace-canvas canvas')?.height === 600
  );
  await page.locator('.workspace-processing').waitFor({ state: 'hidden' });
  await page.keyboard.press('Control+z');
  assert.equal(
    await page
      .getByRole('button', { name: '垂直拼接', exact: true })
      .getAttribute('aria-pressed'),
    'true'
  );
  assert.equal(await page.locator('#overlap-0').inputValue(), '1');
  await page.getByRole('button', { name: '在画布定位接缝 1' }).click();
  await page.getByRole('button', { name: '增加重合 1 像素' }).click();
  assert.equal(await page.locator('#overlap-0').inputValue(), '2');
  await page.evaluate(() => {
    const descriptor = Object.getOwnPropertyDescriptor(
      HTMLImageElement.prototype,
      'src'
    );
    window.__originalImageSrcDescriptor = descriptor;
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      configurable: true,
      get() {
        return descriptor.get.call(this);
      },
      set(value) {
        if (typeof value === 'string' && value.startsWith('blob:'))
          setTimeout(() => descriptor.set.call(this, value), 800);
        else descriptor.set.call(this, value);
      },
    });
  });
  await page.getByRole('button', { name: '只重新匹配这处' }).click();
  await page.getByRole('button', { name: '取消对齐', exact: true }).waitFor();
  await page.getByRole('button', { name: '取消对齐', exact: true }).click();
  await page.locator('.workspace-processing').waitFor({ state: 'hidden' });
  assert.equal(
    await page.locator('#overlap-0').inputValue(),
    '2',
    'cancelling a seam match must preserve the existing overlap'
  );
  await page.evaluate(() => {
    Object.defineProperty(
      HTMLImageElement.prototype,
      'src',
      window.__originalImageSrcDescriptor
    );
    delete window.__originalImageSrcDescriptor;
  });
  await page.getByRole('button', { name: '只重新匹配这处' }).click();
  await page.waitForFunction(
    () => document.querySelector('#overlap-0')?.value === '0'
  );
  console.log(
    'PASS: direction-aware history, seam microscope, single-seam rematch'
  );
  await dock.getByRole('button', { name: '美化', exact: true }).click();
  const beforeMockup = await canvas.evaluate((c) => ({
    width: c.width,
    height: c.height,
  }));
  await page.getByRole('combobox').selectOption('iphone16pro');
  await page.waitForFunction(
    (before) => {
      const canvas = document.querySelector('.workspace-canvas canvas');
      return (
        canvas &&
        (canvas.width !== before.width || canvas.height !== before.height)
      );
    },
    beforeMockup
  );
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.workspace-canvas canvas');
    if (!canvas) return false;
    return (
      canvas.clientWidth > 0 &&
      canvas.clientHeight > 0 &&
      Math.abs(
        canvas.clientWidth / canvas.width -
          canvas.clientHeight / canvas.height
      ) < 0.01
    );
  });
  const decorated = await download(
    page,
    page
      .locator('header')
      .getByRole('button', { name: '快速保存图片', exact: true })
  );
  await dock.getByRole('button', { name: '裁剪', exact: true }).click();
  await page.getByRole('button', { name: '标注与打码', exact: true }).click();
  const fromMarkup = await download(
    page,
    page
      .locator('header')
      .getByRole('button', { name: '快速保存图片', exact: true })
  );
  assert.ok(
    decorated.equals(fromMarkup),
    'export must include the same mockup from every tool'
  );
  const exportedWidth = decorated.readUInt32BE(16);
  const exportedHeight = decorated.readUInt32BE(20);
  await dock.getByRole('button', { name: '导出', exact: true }).click();
  const exportSpec = page.locator('[aria-label="导出规格"]');
  await exportSpec.waitFor();
  assert.match(
    await exportSpec.textContent(),
    new RegExp(`最终输出：${exportedWidth} × ${exportedHeight} px`),
    'the displayed final dimensions must match the downloaded framed PNG'
  );
  assert.match(await exportSpec.textContent(), /原始内容：\d+ × \d+ px/);
  await page.getByText('更多保存选项（画质、PDF、分段）', { exact: true }).click();
  const pngFormat = page.getByRole('button', { name: 'PNG · 清晰推荐' });
  const jpegFormat = page.getByRole('button', { name: 'JPEG · 文件较小' });
  assert.equal(await pngFormat.getAttribute('aria-pressed'), 'true');
  await jpegFormat.click();
  assert.equal(await jpegFormat.getAttribute('aria-pressed'), 'true');
  assert.equal(await pngFormat.getAttribute('aria-pressed'), 'false');
  await pngFormat.click();
  const singlePdf = page.getByRole('button', { name: '单页长图 PDF' });
  const multiPdf = page.getByRole('button', { name: '自动分页 (A4 比例)' });
  assert.equal(await singlePdf.getAttribute('aria-pressed'), 'true');
  await multiPdf.click();
  assert.equal(await multiPdf.getAttribute('aria-pressed'), 'true');
  await singlePdf.click();
  const exportWidth = page.getByRole('spinbutton', { name: '导出宽度' });
  await exportWidth.fill('150');
  await page.waitForFunction(
    (width) =>
      !document.querySelector('[aria-label="导出规格"]')?.textContent.includes(
        `最终输出：${width} ×`
      ),
    exportedWidth
  );
  assert.match(await exportSpec.textContent(), /输出宽度 150 px/);
  await exportWidth.fill('0');
  await page.waitForFunction(
    ({ width, height }) =>
      document.querySelector('[aria-label="导出规格"]')?.textContent.includes(
        `最终输出：${width} × ${height} px`
      ),
    { width: exportedWidth, height: exportedHeight }
  );
  await page.getByRole('spinbutton', { name: 'PDF PPI' }).fill('0');
  await page.locator('#export-scale').fill('300');
  await page.getByText(/预计 \d+ 段，打包为一个 ZIP 文件/).waitFor();
  await page.locator('#export-scale').fill('0');
  console.log(
    'PASS: final framed dimensions, format/PDF pressed states, and segment preview'
  );
  await dock.getByRole('button', { name: '裁剪', exact: true }).click();
  await page.getByRole('button', { name: '标注与打码', exact: true }).click();
  await page.getByRole('button', { name: '全览', exact: true }).click();
  await page.waitForFunction(
    () =>
      document.querySelector('.workspace-canvas canvas').getBoundingClientRect()
        .y >= 0
  );
  await page.getByRole('button', { name: '矩形框', exact: true }).click();
  const r = await canvas.boundingBox();
  const dims = await canvas.evaluate((c) => ({ w: c.width, h: c.height }));
  const start = { x: r.x + r.width * 0.2, y: r.y + r.height * 0.08 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 50, start.y + 30, { steps: 4 });
  await page.mouse.up();
  await page.getByRole('button', { name: '选择模式', exact: true }).click();
  await page.mouse.click(start.x + 20, start.y + 15);
  await page.getByRole('region', { name: '选中标注设置' }).waitFor();
  await page.getByRole('spinbutton', { name: '标注 X 坐标' }).fill('30');
  await page.getByRole('button', { name: '删除此标注', exact: true }).click();
  assert.equal(await page.locator('[data-annotation-selection]').count(), 0);
  assert.ok(dims.w > 0 && dims.h > 0);
  console.log(
    'PASS: tool-independent export, anchored object selection, editing, deletion'
  );
  await page.evaluate(() => {
    window.__originalCanvasToBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      window.__originalCanvasToBlob.call(
        this,
        (blob) => setTimeout(() => callback(blob), 800),
        type,
        quality
      );
    };
  });
  let cancelledDownloads = 0;
  const countCancelledDownload = () => cancelledDownloads++;
  page.on('download', countCancelledDownload);
  await page
    .locator('header')
    .getByRole('button', { name: '快速保存图片', exact: true })
    .click();
  const cancelExport = page.getByRole('button', { name: '取消导出', exact: true });
  await cancelExport.waitFor();
  await cancelExport.click();
  await page.locator('.workspace-processing').waitFor({ state: 'hidden' });
  await page.getByText('已取消导出，项目未改动。', { exact: true }).waitFor();
  await page.waitForTimeout(250);
  assert.equal(
    cancelledDownloads,
    0,
    'cancelling an in-progress encode must not download a partial file'
  );
  page.off('download', countCancelledDownload);
  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toBlob = window.__originalCanvasToBlob;
    delete window.__originalCanvasToBlob;
  });
  console.log('PASS: long exports show progress and can be cancelled without a file');
  await page.waitForTimeout(1100);
  await page.reload();
  await page.getByRole('button', { name: '恢复草稿', exact: true }).click();
  await canvas.waitFor();
  await dock.getByRole('button', { name: '美化', exact: true }).click();
  assert.equal(
    await page.getByRole('combobox').first().inputValue(),
    'iphone16pro'
  );
  console.log(
    'PASS: IndexedDB draft restores original files and complete project settings'
  );
  await waitForDraftImages(page, files.length);
  await dock.getByRole('button', { name: '素材', exact: true }).click();
  for (let i = 0; i < files.length; i++)
    await page
      .getByRole('button', { name: '移除图片', exact: true })
      .first()
      .click();
  await canvas.waitFor({ state: 'hidden' });
  await waitForDraftImages(page, 0);
  await page.keyboard.press('Control+z');
  await canvas.waitFor();
  await waitForDraftImages(page, 1);
  await page.getByRole('button', { name: '移除图片', exact: true }).click();
  await canvas.waitFor({ state: 'hidden' });
  await page.waitForTimeout(1000);
  await page.reload();
  assert.equal(
    await page.getByRole('button', { name: '恢复草稿', exact: true }).count(),
    0
  );
  console.log(
    'PASS: removing the last image clears its draft; undo saves the restored project'
  );
  const draftQueue = await page.evaluate(async () => {
    const { saveDraft, deleteDraft, loadDraft } =
      await import('/src/utils/drafts.ts');
    const { emptyProject } = await import('/src/utils/project.ts');
    const src = URL.createObjectURL(new Blob(['queued source']));
    const project = emptyProject();
    project.images = [
      {
        id: 'queued',
        src,
        name: 'queued.png',
        width: 1,
        height: 1,
        cropTop: 0,
        cropBottom: 0,
        cropLeft: 0,
        cropRight: 0,
      },
    ];
    const originalFetch = window.fetch;
    let release, started;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const reading = new Promise((resolve) => {
      started = resolve;
    });
    window.fetch = async (...args) => {
      if (args[0] === src) {
        started();
        await gate;
      }
      return originalFetch(...args);
    };
    try {
      const saving = saveDraft(project);
      await reading;
      let deleted = false;
      const deleting = deleteDraft().then(() => {
        deleted = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
      const waitedForSave = !deleted;
      release();
      await Promise.all([saving, deleting]);
      const final = await loadDraft();
      if (final)
        for (const image of final.project.images)
          URL.revokeObjectURL(image.src);
      return { waitedForSave, empty: final === null };
    } finally {
      release();
      window.fetch = originalFetch;
      URL.revokeObjectURL(src);
    }
  });
  assert.deepEqual(draftQueue, { waitedForSave: true, empty: true });
  console.log('PASS: a slow pending save cannot resurrect a deleted draft');
  const draftBlobRace = await page.evaluate(async () => {
    const { saveDraft, deleteDraft, loadDraft } =
      await import('/src/utils/drafts.ts');
    const { emptyProject } = await import('/src/utils/project.ts');
    const src = URL.createObjectURL(new Blob(['race source']));
    const project = emptyProject();
    project.images = [
      {
        id: 'race',
        src,
        name: 'race.png',
        width: 1,
        height: 1,
        cropTop: 0,
        cropBottom: 0,
        cropLeft: 0,
        cropRight: 0,
      },
    ];
    const originalFetch = window.fetch;
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    let started = false;
    window.fetch = async (...args) => {
      if (args[0] === src) {
        started = true;
        await gate;
        return new Response(new Blob(['race source']));
      }
      return originalFetch(...args);
    };
    try {
      const saving = saveDraft(project);
      const startedImmediately = started;
      URL.revokeObjectURL(src);
      release();
      await saving;
      const stored = await loadDraft();
      const text = stored
        ? await (await fetch(stored.project.images[0].src)).text()
        : '';
      if (stored)
        for (const image of stored.project.images)
          URL.revokeObjectURL(image.src);
      return { startedImmediately, text };
    } finally {
      release();
      window.fetch = originalFetch;
      await deleteDraft();
    }
  });
  assert.deepEqual(
    draftBlobRace,
    { startedImmediately: true, text: 'race source' },
    'draft Blob reads must start before the editor can revoke the source URL'
  );
  console.log('PASS: queued draft saves capture blobs before URL revocation');
  const draftReadFailure = await page.evaluate(async () => {
    const { saveDraft, deleteDraft } = await import('/src/utils/drafts.ts');
    const { emptyProject } = await import('/src/utils/project.ts');
    const makeProject = (id, src) => {
      const project = emptyProject();
      project.images = [
        {
          id,
          src,
          name: `${id}.png`,
          width: 1,
          height: 1,
          cropTop: 0,
          cropBottom: 0,
          cropLeft: 0,
          cropRight: 0,
        },
      ];
      return project;
    };
    const slowSrc = URL.createObjectURL(new Blob(['slow source']));
    const failedSrc = URL.createObjectURL(new Blob(['failed source']));
    const originalFetch = window.fetch;
    const unhandled = [];
    const onUnhandled = (event) => {
      unhandled.push(String(event.reason));
      event.preventDefault();
    };
    window.addEventListener('unhandledrejection', onUnhandled);
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    window.fetch = async (...args) => {
      if (args[0] === slowSrc) await gate;
      if (args[0] === failedSrc) throw new Error('simulated blob read failure');
      return originalFetch(...args);
    };
    try {
      const slowSave = saveDraft(makeProject('slow', slowSrc));
      const failedSave = saveDraft(makeProject('failed', failedSrc));
      await new Promise((resolve) => setTimeout(resolve, 30));
      release?.();
      await slowSave;
      let rejected = false;
      try {
        await failedSave;
      } catch {
        rejected = true;
      }
      return { rejected, unhandled };
    } finally {
      release?.();
      window.removeEventListener('unhandledrejection', onUnhandled);
      window.fetch = originalFetch;
      URL.revokeObjectURL(slowSrc);
      URL.revokeObjectURL(failedSrc);
      await deleteDraft();
    }
  });
  assert.deepEqual(
    draftReadFailure,
    { rejected: true, unhandled: [] },
    'a failed Blob read while queued must reject its save without an unhandled rejection'
  );
  console.log('PASS: queued draft Blob failures reject without unhandled errors');
  const nativeResults = await page.evaluate(async () => {
    const { downloadBlob } = await import('/src/utils/download.ts');
    const blob = new Blob(['native-test'], { type: 'image/png' });
    const results = [];
    for (const kind of ['success', 'failure', 'cancelled']) {
      window.AndroidApp = {
        saveFile: (_data, _mime, _name, id) =>
          queueMicrotask(() =>
            window.dispatchEvent(
              new CustomEvent('picsew-export-result', {
                detail: {
                  id,
                  success: kind === 'success',
                  cancelled: kind === 'cancelled',
                  message: kind,
                },
              })
            )
          ),
      };
      try {
        results.push(await downloadBlob(blob, 'image/png', 'fixture.png'));
      } catch (e) {
        results.push(e.name === 'AbortError' ? 'cancelled' : e.message);
      }
    }
    delete window.AndroidApp;
    return results;
  });
  assert.deepEqual(nativeResults, ['success', 'failure', 'cancelled']);
  const nativeTimeoutModes = await page.evaluate(async () => {
    const { downloadBlob } = await import('/src/utils/download.ts');
    const originalSetTimeout = window.setTimeout;
    const run = async (mode) => {
      const delays = [];
      window.setTimeout = (callback, delay, ...args) => {
        delays.push(delay);
        return originalSetTimeout(callback, delay, ...args);
      };
      window.AndroidApp = {
        getSaveMode: () => mode,
        saveFile: (_data, _mime, _name, id) => {
          queueMicrotask(() =>
            window.dispatchEvent(
              new CustomEvent('picsew-export-result', {
                detail: { id, success: true, message: 'saved' },
              })
            )
          );
          return mode;
        },
      };
      try {
        await downloadBlob(new Blob(['x']), 'image/png', 'fixture.png');
      } finally {
        window.setTimeout = originalSetTimeout;
        delete window.AndroidApp;
      }
      return delays;
    };
    const legacy = await run('legacy');
    const mediaStore = await run('media-store');
    let busyMessage = '';
    window.AndroidApp = {
      getSaveMode: () => 'legacy',
      saveFile: () => 'busy',
    };
    try {
      await downloadBlob(new Blob(['x']), 'image/png', 'fixture.png');
    } catch (error) {
      busyMessage = error.message;
    } finally {
      delete window.AndroidApp;
    }
    return { legacy, mediaStore, busyMessage };
  });
  assert.equal(nativeTimeoutModes.legacy.includes(180000), false);
  assert.equal(nativeTimeoutModes.mediaStore.includes(180000), true);
  assert.match(nativeTimeoutModes.busyMessage, /请先完成上一个文件/);
  const ignoresMalformed = await page.evaluate(async () => {
    const { downloadBlob } = await import('/src/utils/download.ts');
    window.AndroidApp = {
      saveFile: (_data, _mime, _name, id) => {
        window.dispatchEvent(
          new CustomEvent('picsew-export-result', { detail: null })
        );
        window.dispatchEvent(
          new CustomEvent('picsew-export-result', {
            detail: { id, success: 'yes', message: 42 },
          })
        );
        window.dispatchEvent(
          new CustomEvent('picsew-export-result', {
            detail: { id, success: true, message: 'saved' },
          })
        );
      },
    };
    try {
      return await downloadBlob(new Blob(['x']), 'image/png', 'fixture.png');
    } finally {
      delete window.AndroidApp;
    }
  });
  assert.equal(
    ignoresMalformed,
    'saved',
    'malformed bridge events cannot break a pending save'
  );

  console.log(
    'PASS: native save success, failure, and cancellation propagate to the web layer'
  );

  const touchContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  });
  const touchPage = await touchContext.newPage();
  await touchPage.goto('http://127.0.0.1:4175/');
  await touchPage
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'touch.png',
      mimeType: 'image/png',
      buffer: Buffer.from(files[0], 'base64'),
    });
  const touchCanvas = touchPage.locator('.workspace-canvas canvas');
  await touchCanvas.waitFor();
  await touchPage.waitForTimeout(400);
  const beforePinch = await touchCanvas.boundingBox();
  const box = await touchPage.locator('.workspace-canvas').boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  const cdp = await touchContext.newCDPSession(touchPage);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [
      { x: x - 20, y },
      { x: x + 20, y },
    ],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [
      { x: x - 45, y },
      { x: x + 45, y },
    ],
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  });
  const afterPinch = await touchCanvas.boundingBox();
  assert.ok(
    afterPinch.width > beforePinch.width * 1.5,
    'two-finger pinch zooms the canvas'
  );
  await touchContext.close();
  console.log('PASS: mobile two-finger canvas zoom');

  assert.deepEqual(pageErrors, [], 'no uncaught application errors');
  await context.close();
  // Production-only PWA: install the worker, launch offline, and accept a share POST.
  const offline = await browser.newContext();
  const app = await offline.newPage();
  await app.goto('http://127.0.0.1:4176/');
  await app.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await app.reload();
  await app.waitForFunction(() => !!navigator.serviceWorker.controller);
  await offline.setOffline(true);
  await app.reload();
  await app.getByRole('heading', { name: '多张截图，一张长图' }).waitFor();
  const share = await app.evaluate(async (data) => {
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    const form = new FormData();
    form.append('images', blob, 'shared.png');
    const result = await fetch('./share-target', {
      method: 'POST',
      body: form,
    });
    return result.url;
  }, files[0]);
  assert.match(share, /share=/);
  await app.goto(share);
  await app.locator('.workspace-canvas canvas').waitFor({ timeout: 30000 });
  console.log(
    'PASS: production app shell works offline and imports a system share locally'
  );
  await app.waitForFunction(
    () => !new URL(location.href).searchParams.has('share')
  );
  const shareGuards = await app.evaluate(async (data) => {
    const svg = new FormData();
    svg.append(
      'images',
      new Blob(['<svg></svg>'], { type: 'image/svg+xml' }),
      'fake.svg'
    );
    const unsupported = await fetch('./share-target', {
      method: 'POST',
      body: svg,
    });
    const codes = [];
    for (let i = 0; i < 4; i++) {
      const form = new FormData();
      form.append(
        'images',
        await (await fetch(`data:image/png;base64,${data}`)).blob(),
        `pending-${i}.png`
      );
      const response = await fetch('./share-target', {
        method: 'POST',
        body: form,
      });
      codes.push(response.status);
    }
    return { unsupported: unsupported.status, codes };
  }, files[0]);
  assert.equal(
    shareGuards.unsupported,
    400,
    'active image formats cannot enter the share inbox'
  );
  assert.deepEqual(
    shareGuards.codes,
    [200, 200, 200, 409],
    'a full inbox rejects another batch without overwriting pending files'
  );
  console.log('PASS: share-target raster allowlist and bounded pending inbox');
  await app.goto('http://127.0.0.1:4176/');
  await app.locator('.workspace-canvas canvas').waitFor({ timeout: 30000 });
  await app.waitForFunction(
    () =>
      new Promise((resolve) => {
        const r = indexedDB.open('picsew-local', 1);
        r.onsuccess = () => {
          const db = r.result,
            tx = db.transaction('inbox', 'readonly'),
            q = tx.objectStore('inbox').count();
          tx.oncomplete = () => {
            resolve(q.result === 2);
            db.close();
          };
        };
      })
  );
  console.log(
    'PASS: reopening the app recovers an interrupted share and frees inbox capacity'
  );

  await offline.close();
} finally {
  await browser?.close();
  for (const server of servers) stopProcessTree(server.pid);
}
