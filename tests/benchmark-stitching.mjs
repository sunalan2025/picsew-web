import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnNpm, stopProcessTree } from './spawnNpm.mjs';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, '.cache', 'eval');
const PUBLIC_ROOT = path.join(OUT_DIR, 'ropstitch', 'stitch_real');
const PORT = 4180;
const URL = `http://127.0.0.1:${PORT}/`;
const CHROME_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
].filter(Boolean);
const executablePath = CHROME_CANDIDATES.find((candidate) =>
  fs.existsSync(candidate)
);

const server = spawnNpm(
  [
    'run',
    'dev',
    '--',
    '--host',
    '127.0.0.1',
    '--port',
    String(PORT),
    '--strictPort',
  ],
  { stdio: 'ignore', detached: true }
);
server.unref();

let browser;
try {
  let ready = false;
  for (let i = 0; i < 80; i++) {
    try {
      if ((await fetch(URL)).ok) {
        ready = true;
        break;
      }
    } catch {
      // Wait for Vite.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(ready, 'Vite benchmark server was not ready');

  browser = await chromium.launch({ headless: true, executablePath });
  const context = await browser.newContext({
    viewport: { width: 1340, height: 900 },
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  await page.goto(URL);

  const publicResults = fs.existsSync(PUBLIC_ROOT)
    ? await page.evaluate(async (names) => {
        const { detectOverlapAsync } = await import('/src/utils/stitching.ts');
        const base = '/.cache/eval/ropstitch/stitch_real';
        const load = async (dir, name) => {
          const image = new Image();
          image.src = `${base}/${dir}/${name}`;
          await image.decode();
          return image;
        };
        const results = [];
        for (const name of names) {
          const [a, b] = await Promise.all([
            load('input1', name),
            load('input2', name),
          ]);
          const started = performance.now();
          const match = await detectOverlapAsync(a, b, 1, 'horizontal');
          results.push({
            name,
            a: [a.naturalWidth, a.naturalHeight],
            b: [b.naturalWidth, b.naturalHeight],
            ms: Math.round((performance.now() - started) * 10) / 10,
            ...match,
          });
          a.src = '';
          b.src = '';
        }
        return results;
      }, fs.readdirSync(path.join(PUBLIC_ROOT, 'input1')).sort())
    : [];

  const synthetic = await page.evaluate(async () => {
    const { detectOverlapAsync } = await import('/src/utils/stitching.ts');
    const types = [
      'article',
      'chat',
      'code',
      'table',
      'settings',
      'product',
      'document',
      'repeated',
    ];
    const overlaps = [0.2, 0.3, 0.45, 0.6];
    const cases = Array.from({ length: 36 }, (_, index) => {
      if (index === 0)
        return {
          id: 'synthetic-01',
          type: 'article',
          theme: 'light',
          axis: 'vertical',
          tile: [390, 844],
          count: 3,
          overlapRatio: 0.3,
          header: 'none',
          format: 'png',
          seed: 17,
        };
      const horizontal = index >= 24 && index < 28;
      const desktop = index % 4 === 0;
      const tile = horizontal
        ? [844, 390]
        : desktop
          ? [1280, 800]
          : [390, 844];
      return {
        id: `synthetic-${String(index + 1).padStart(2, '0')}`,
        type: types[index % types.length],
        theme: index % 3 === 0 ? 'dark' : 'light',
        axis: horizontal ? 'horizontal' : 'vertical',
        tile,
        count: 2 + (index % 4),
        overlapRatio: overlaps[index % overlaps.length],
        header:
          index % 11 === 0
            ? 'dynamic'
            : index % 7 === 0
              ? 'static'
              : 'none',
        format: index % 6 === 0 ? 'jpeg' : 'png',
        seed: index + 17,
      };
    });
    cases.push({
      id: 'synthetic-37',
      type: 'table',
      theme: 'light',
      axis: 'horizontal',
      tile: [844, 390],
      count: 2,
      overlapRatio: 0.6,
      header: 'none',
      format: 'png',
      seed: 99,
    });

    const sentences = [
      '把复杂的操作拆成清晰的小步骤，让每个人都能顺利完成。',
      '本地处理可以保护隐私，也不需要等待网络上传。',
      '在移动端保持画布可见，调整参数时立即看到结果。',
      '记录灵感、整理资料、分享经验，都从一张截图开始。',
      '当内容重复出现时，系统应该谨慎处理并明确提示。',
      '好的工具不仅要正确，还要让用户知道下一步该做什么。',
    ];
    const blockHtml = (item, index) => {
      const n = index + 1;
      const text = `${sentences[index % sentences.length]} 记录编号 A${n}。`;
      if (item.type === 'article')
        return `<article class="block article"><h2>${n}. ${['项目记录', '设计评审', '用户反馈', '版本计划', '实验笔记', '协作总结'][index % 6]}</h2><p>${text}</p><p>${sentences[(index + 1) % sentences.length]} 节点 ${n} 的关键结论已同步到团队文档。</p><div class="photo"></div></article>`;
      if (item.type === 'chat')
        return `<section class="block chat"><div class="msg"><b>林同学 · ${String(9 + (n % 10)).padStart(2, '0')}:${String((n * 7) % 60).padStart(2, '0')}</b><p>${text}</p></div><div class="msg me"><b>我 · ${n}</b><p>${sentences[(index + 2) % sentences.length]} 这条消息对应任务 ${n}。</p></div><div class="msg"><b>林同学</b><p>收到，我先整理第 ${n} 项。</p></div></section>`;
      if (item.type === 'code')
        return `<pre class="block code"><span>${n * 10 + 1}</span> const project${n} = await openProject(${n});\n<span>${n * 10 + 2}</span> const images${n} = project${n}.images.map(load);\n<span>${n * 10 + 3}</span> await detectOverlaps(images${n}, { seam: ${n} });\n<span>${n * 10 + 4}</span> return renderProject(project${n});</pre>`;
      if (item.type === 'table')
        return `<section class="block table-wrap"><h2>数据汇总 ${n}</h2><table><thead><tr><th>项目</th><th>状态</th><th>数值</th></tr></thead><tbody>${Array.from({ length: 6 }, (_, row) => `<tr><td>任务 ${n}-${row + 1}</td><td>${row % 2 ? '完成' : '进行中'}</td><td>${(n * 37 + row * 13) % 997}</td></tr>`).join('')}</tbody></table></section>`;
      if (item.type === 'settings')
        return `<section class="block settings"><h2>偏好设置 · 方案 ${n}</h2>${Array.from({ length: 5 }, (_, row) => `<div class="setting"><span>${['自动保存', '本地草稿', '拼接提醒', '深色外观', '导出水印'][row]} ${n}-${row + 1}</span><i class="${(row + n) % 2 ? 'on' : ''}"></i></div>`).join('')}</section>`;
      if (item.type === 'product')
        return `<section class="block product"><div class="product-photo"></div><h2>旅行收纳套装 ${n}</h2><p>轻便耐用，适合短途出行 · 型号 T${n}</p><strong>¥ ${129 + n * 7}</strong><small>★ 4.${n % 9} · 已售 ${n * 23}</small></section>`;
      if (item.type === 'document')
        return `<article class="block document"><h2>会议纪要 · 第 ${n} 次讨论</h2><p>${text}</p><div class="whitespace"></div><p>${sentences[(index + 3) % sentences.length]} 后续行动项已分配给成员 ${n}。</p></article>`;
      return `<section class="block repeated"><div class="repeat-row"><span class="avatar"></span><div><b>重复列表项目</b><p>相同的内容用于测试重复纹理和歧义保护。</p></div><em>12:00</em></div></section>`;
    };

    const makeHtml = (item) => {
      const [tileW, tileH] = item.tile;
      const vertical = item.axis === 'vertical';
      const tileAlong = vertical ? tileH : tileW;
      const trueOverlap = Math.floor(tileAlong * (1 - item.overlapRatio));
      const step = tileAlong - trueOverlap;
      const fullAlong = tileAlong + (item.count - 1) * step;
      const fullWidth = vertical ? tileW : fullAlong;
      const fullHeight = vertical ? fullAlong : tileH;
      const blockSize = vertical ? 230 : 340;
      const blocks = Math.ceil(fullAlong / blockSize) + 2;
      return `<!doctype html><html><head><meta charset="utf-8"><style>
        *{box-sizing:border-box} html,body{margin:0;padding:0;overflow:hidden;font-family:system-ui,"Microsoft YaHei",sans-serif}
        body{width:${fullWidth}px;height:${fullHeight}px;background:var(--bg);color:var(--fg)}
        .strip{display:flex;flex-direction:${vertical ? 'column' : 'row'};width:${fullWidth}px;height:${fullHeight}px}
        .block{flex:0 0 auto;border-bottom:1px solid var(--line);padding:22px 24px;overflow:hidden}
        body.light{--bg:#f8fafc;--fg:#0f172a;--muted:#475569;--line:#e2e8f0;--card:#fff;--accent:#2563eb}
        body.dark{--bg:#0b1220;--fg:#e5e7eb;--muted:#94a3b8;--line:#1e293b;--card:#111c31;--accent:#60a5fa}
        h2{font-size:22px;margin:0 0 14px} p{font-size:15px;line-height:1.7;color:var(--muted);margin:8px 0}
        .article{width:${vertical ? fullWidth : blockSize}px;height:${vertical ? blockSize : fullHeight}px}.photo{height:70px;border-radius:12px;background:linear-gradient(120deg,var(--accent),#a78bfa);margin-top:12px}
        .chat{width:${vertical ? fullWidth : blockSize}px;height:${vertical ? blockSize : fullHeight}px}.msg{max-width:78%;padding:8px 12px;border-radius:14px;background:var(--card);margin:8px 0}.msg.me{margin-left:auto;background:var(--accent);color:white}.msg b{font-size:12px}.msg p{margin:3px 0 0;color:inherit;font-size:14px}
        .code{width:${vertical ? fullWidth : blockSize}px;height:${vertical ? blockSize : fullHeight}px;margin:0;background:#0f172a;color:#dbeafe;font:14px/1.8 ui-monospace,monospace;white-space:pre}.code span{color:#64748b;display:inline-block;width:34px}
        .table-wrap{width:${vertical ? fullWidth : blockSize}px;height:${vertical ? blockSize : fullHeight}px}table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:9px 8px;border-bottom:1px solid var(--line)}th{color:var(--muted)}
        .settings{width:${vertical ? fullWidth : blockSize}px;height:${vertical ? blockSize : fullHeight}px}.setting{display:flex;align-items:center;justify-content:space-between;padding:13px 4px;border-bottom:1px solid var(--line)}.setting i{width:42px;height:24px;border-radius:20px;background:#64748b;position:relative}.setting i:after{content:"";position:absolute;width:20px;height:20px;border-radius:50%;background:white;top:2px;left:2px}.setting i.on{background:var(--accent)}.setting i.on:after{left:20px}
        .product{width:${vertical ? fullWidth : blockSize}px;height:${vertical ? blockSize : fullHeight}px}.product-photo{height:86px;border-radius:12px;background:linear-gradient(135deg,#fda4af,#fcd34d);margin-bottom:10px}.product strong{color:#dc2626;font-size:20px}.product small{display:block;color:var(--muted);margin-top:6px}
        .document{width:${vertical ? fullWidth : blockSize}px;height:${vertical ? blockSize : fullHeight}px}.whitespace{height:70px}
        .repeated{width:${vertical ? fullWidth : blockSize}px;height:${vertical ? blockSize : fullHeight}px;padding:12px 16px}.repeat-row{display:flex;align-items:center;gap:12px;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--card)}.repeat-row .avatar{width:38px;height:38px;border-radius:50%;background:var(--accent);flex:0 0 auto}.repeat-row p{margin:2px 0 0;font-size:13px}.repeat-row em{margin-left:auto;color:var(--muted);font-size:12px;font-style:normal}
      </style></head><body class="${item.theme}"><div class="strip">${Array.from({ length: blocks }, (_, index) => blockHtml(item, index + item.seed)).join('')}</div></body></html>`;
    };

    const generator = document.createElement('iframe');
    generator.style.cssText =
      'position:fixed;left:-20000px;top:0;width:1px;height:1px;border:0';
    document.body.append(generator);
    const results = [];
    const artifacts = [];
    let firstTiles = null;
    let firstExpected = null;
    let firstCase = null;
    let recoveryTiles = null;
    let recoveryCase = null;
    let falseAcceptTiles = null;
    let falseAcceptCase = null;

    for (const item of cases) {
      const [tileW, tileH] = item.tile;
      const vertical = item.axis === 'vertical';
      const tileAlong = vertical ? tileH : tileW;
      const trueOverlap = Math.floor(tileAlong * (1 - item.overlapRatio));
      const step = tileAlong - trueOverlap;
      const fullAlong = tileAlong + (item.count - 1) * step;
      const fullWidth = vertical ? tileW : fullAlong;
      const fullHeight = vertical ? fullAlong : tileH;
      generator.style.width = `${fullWidth}px`;
      generator.style.height = `${fullHeight}px`;
      const doc = generator.contentDocument;
      doc.open();
      doc.write(makeHtml(item));
      doc.close();
      await generator.contentDocument.fonts.ready;
      const fullCanvas = generator.contentDocument.createElement('canvas');
      fullCanvas.width = fullWidth;
      fullCanvas.height = fullHeight;
      const fullContext = fullCanvas.getContext('2d');
      const serialized = new XMLSerializer().serializeToString(doc.documentElement);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${fullWidth}" height="${fullHeight}"><foreignObject width="100%" height="100%">${serialized}</foreignObject></svg>`;
      const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      const rendered = new Image();
      rendered.src = svgUrl;
      await rendered.decode();
      fullContext.drawImage(rendered, 0, 0);

      const drawHeader = (context, index) => {
        if (item.header === 'none') return;
        const horizontal = item.axis === 'horizontal';
        const thickness = horizontal ? 92 : 64;
        context.fillStyle = item.theme === 'dark' ? '#111c31' : '#ffffff';
        if (horizontal) context.fillRect(0, 0, thickness, tileH);
        else context.fillRect(0, 0, tileW, thickness);
        context.fillStyle = item.theme === 'dark' ? '#e5e7eb' : '#0f172a';
        context.font = '600 15px system-ui';
        const label =
          item.header === 'dynamic'
            ? `Picsew  ${String(9 + (index % 3)).padStart(2, '0')}:${String(10 + index * 7).padStart(2, '0')}`
            : 'Picsew  Local';
        if (horizontal) {
          context.save();
          context.translate(24, tileH - 24);
          context.rotate(-Math.PI / 2);
          context.fillText(label, 0, 0);
          context.restore();
        } else {
          context.fillText(label, 18, 39);
        }
      };

      const tiles = [];
      const images = [];
      for (let index = 0; index < item.count; index++) {
        const tile = document.createElement('canvas');
        tile.width = tileW;
        tile.height = tileH;
        const context = tile.getContext('2d');
        context.drawImage(
          fullCanvas,
          vertical ? 0 : index * step,
          vertical ? index * step : 0,
          tileW,
          tileH,
          0,
          0,
          tileW,
          tileH
        );
        drawHeader(context, index);
        const mime = item.format === 'jpeg' ? 'image/jpeg' : 'image/png';
        const quality = item.format === 'jpeg' ? 0.86 : undefined;
        const dataUrl = tile.toDataURL(mime, quality);
        tiles.push(dataUrl);
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        images.push(image);
      }

      drawHeader(fullContext, 0);
      const expected = fullCanvas.toDataURL('image/png');
      if (
        ['synthetic-01', 'synthetic-03', 'synthetic-05', 'synthetic-09', 'synthetic-25', 'synthetic-28'].includes(
          item.id
        )
      )
        artifacts.push({ id: item.id, tile: tiles[0], expected });
      if (!firstTiles) {
        firstTiles = tiles;
        firstExpected = expected;
        firstCase = { ...item, fullSize: [fullWidth, fullHeight] };
      }
      if (item.id === 'synthetic-03') {
        recoveryTiles = tiles;
        recoveryCase = { ...item, trueOverlap, fullSize: [fullWidth, fullHeight] };
      }
      if (item.id === 'synthetic-37') {
        falseAcceptTiles = tiles;
        falseAcceptCase = { ...item, trueOverlap, fullSize: [fullWidth, fullHeight] };
      }

      const seams = [];
      for (let index = 0; index < images.length - 1; index++) {
        const started = performance.now();
        const match = await detectOverlapAsync(
          images[index],
          images[index + 1],
          1,
          item.axis
        );
        seams.push({
          index,
          trueOverlap,
          ms: Math.round((performance.now() - started) * 10) / 10,
          ...match,
        });
      }
      results.push({ ...item, trueOverlap, fullSize: [fullWidth, fullHeight], seams });
      for (const image of images) image.src = '';
      rendered.src = '';
    }
    generator.remove();
    return { cases: results, firstTiles, firstExpected, firstCase, recoveryTiles, recoveryCase, falseAcceptTiles, falseAcceptCase, artifacts };
  });

  const artifactDir = path.join(OUT_DIR, 'synthetic-artifacts');
  fs.mkdirSync(artifactDir, { recursive: true });
  for (const artifact of synthetic.artifacts) {
    fs.writeFileSync(
      path.join(artifactDir, `${artifact.id}-tile.png`),
      Buffer.from(artifact.tile.split(',')[1], 'base64')
    );
    fs.writeFileSync(
      path.join(artifactDir, `${artifact.id}-expected.png`),
      Buffer.from(artifact.expected.split(',')[1], 'base64')
    );
  }

  const summarize = (rows) => {
    const values = rows.map((row) => row.ms).sort((a, b) => a - b);
    const percentile = (p) =>
      values.length ? values[Math.min(values.length - 1, Math.floor(values.length * p))] : 0;
    return {
      count: rows.length,
      meanMs: values.length
        ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10
        : 0,
      medianMs: values.length ? values[Math.floor(values.length / 2)] : 0,
      p95Ms: percentile(0.95),
    };
  };

  const syntheticSeams = synthetic.cases.flatMap((item) =>
    item.seams.map((seam) => {
      const tolerance = Math.max(2, Math.floor((item.axis === 'vertical' ? item.tile[1] : item.tile[0]) * 0.005));
      const errorPx = Math.abs(seam.overlap - seam.trueOverlap);
      return {
        caseId: item.id,
        type: item.type,
        theme: item.theme,
        axis: item.axis,
        overlapRatio: item.overlapRatio,
        header: item.header,
        format: item.format,
        tolerance,
        errorPx,
        exact: errorPx <= 1,
        acceptable: errorPx <= tolerance,
        accepted: !seam.uncertain,
        autoSuccess: !seam.uncertain && errorPx <= tolerance,
        falseAccept: !seam.uncertain && errorPx > tolerance,
        falseReject: seam.uncertain,
        ...seam,
      };
    })
  );
  const rate = (rows, key) =>
    rows.length ? Math.round((rows.filter((row) => row[key]).length / rows.length) * 1000) / 10 : 0;
  const group = (key) => {
    const groups = new Map();
    for (const row of syntheticSeams) {
      const value = String(row[key]);
      if (!groups.has(value)) groups.set(value, []);
      groups.get(value).push(row);
    }
    return Object.fromEntries(
      [...groups.entries()].map(([name, rows]) => [
        name,
        {
          count: rows.length,
          autoSuccess: rate(rows, 'autoSuccess'),
          exact: rate(rows, 'exact'),
          acceptable: rate(rows, 'acceptable'),
          falseAccept: rate(rows, 'falseAccept'),
          falseReject: rate(rows, 'falseReject'),
          ...summarize(rows),
        },
      ])
    );
  };

  const syntheticSummary = {
    cases: synthetic.cases.length,
    seams: syntheticSeams.length,
    autoSuccess: rate(syntheticSeams, 'autoSuccess'),
    exact: rate(syntheticSeams, 'exact'),
    acceptable: rate(syntheticSeams, 'acceptable'),
    accepted: rate(syntheticSeams, 'accepted'),
    falseAccept: rate(syntheticSeams, 'falseAccept'),
    falseReject: rate(syntheticSeams, 'falseReject'),
    ...summarize(syntheticSeams),
    byType: group('type'),
    byOverlap: group('overlapRatio'),
    byHeader: group('header'),
    byFormat: group('format'),
    byAxis: group('axis'),
    byTheme: group('theme'),
    worst: [...syntheticSeams]
      .sort((a, b) => b.errorPx - a.errorPx)
      .slice(0, 12)
      .map((row) => ({
        caseId: row.caseId,
        type: row.type,
        seam: row.index,
        trueOverlap: row.trueOverlap,
        overlap: row.overlap,
        errorPx: row.errorPx,
        uncertain: row.uncertain,
        confidence: row.confidence,
        error: Math.round(row.error * 100) / 100,
      })),
  };

  assert.equal(
    syntheticSummary.falseAccept,
    0,
    'controlled screenshot benchmark must not accept a wrong seam'
  );

  const publicSummary = {
    pairs: publicResults.length,
    accepted: publicResults.filter((row) => !row.uncertain).length,
    high: publicResults.filter((row) => row.confidence === 'high').length,
    medium: publicResults.filter((row) => row.confidence === 'medium').length,
    low: publicResults.filter((row) => row.confidence === 'low').length,
    medianError: publicResults.length
      ? [...publicResults].sort((a, b) => a.error - b.error)[Math.floor(publicResults.length / 2)].error
      : 0,
    ...summarize(publicResults),
    acceptedSamples: publicResults
      .filter((row) => !row.uncertain)
      .map((row) => ({ name: row.name, overlap: row.overlap, confidence: row.confidence, error: row.error })),
  };

  const runUiFlow = async (mobile) => {
    const uiContext = await browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1340, height: 900 },
      hasTouch: mobile,
      isMobile: mobile,
      serviceWorkers: 'block',
    });
    const ui = await uiContext.newPage();
    const errors = [];
    ui.on('pageerror', (error) => errors.push(error.message));
    const started = Date.now();
    await ui.goto(URL);
    const files = synthetic.firstTiles.map((dataUrl, index) => ({
      name: `benchmark-${index + 1}.${synthetic.firstCase.format === 'jpeg' ? 'jpg' : 'png'}`,
      mimeType: synthetic.firstCase.format === 'jpeg' ? 'image/jpeg' : 'image/png',
      buffer: Buffer.from(dataUrl.split(',')[1], 'base64'),
    }));
    await ui.locator('input[type=file]').first().setInputFiles(files);
    await ui.locator('.workspace-canvas canvas').waitFor();
    await ui.locator('.workspace-processing').waitFor({ state: 'hidden', timeout: 30000 });
    const expected = synthetic.firstCase.axis === 'vertical'
      ? [synthetic.firstCase.tile[0], synthetic.firstCase.fullSize[1]]
      : [synthetic.firstCase.fullSize[0], synthetic.firstCase.tile[1]];
    await ui.waitForFunction(
      (expected) => {
        const canvas = document.querySelector('.workspace-canvas canvas');
        return canvas && canvas.width === expected[0] && canvas.height === expected[1];
      },
      expected,
      { timeout: 10000 }
    );
    const canvasSize = await ui.locator('.workspace-canvas canvas').evaluate((canvas) => [canvas.width, canvas.height]);
    const dock = ui.getByRole('navigation', { name: '主要工具' });
    await dock.getByRole('button', { name: '导出', exact: true }).click();
    const downloadPromise = ui.waitForEvent('download');
    await ui.getByRole('button', { name: '导出并下载', exact: true }).click();
    const download = await downloadPromise;
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const png = Buffer.concat(chunks).toString('base64');
    const exported = await ui.evaluate(async ({ png, expected }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      return { size: [image.naturalWidth, image.naturalHeight], matches: image.naturalWidth === expected[0] && image.naturalHeight === expected[1] };
    }, { png, expected });
    const layout = await ui.evaluate(() => {
      const quick = document.querySelector('button[aria-label="快速保存图片"]');
      const rect = quick?.getBoundingClientRect();
      return {
        viewport: [innerWidth, innerHeight],
        scrollWidth: document.documentElement.scrollWidth,
        quickSave: rect ? { width: Math.round(rect.width), height: Math.round(rect.height) } : null,
      };
    });
    await uiContext.close();
    return {
      mobile,
      durationMs: Date.now() - started,
      canvasSize,
      expectedSize: expected,
      exported,
      layout,
      pageErrors: errors,
    };
  };

  const runRecoveryFlow = async () => {
    const recoveryContext = await browser.newContext({
      viewport: { width: 1340, height: 900 },
      serviceWorkers: 'block',
    });
    const ui = await recoveryContext.newPage();
    const errors = [];
    ui.on('pageerror', (error) => errors.push(error.message));
    const started = Date.now();
    await ui.goto(URL);
    const files = synthetic.recoveryTiles.map((dataUrl, index) => ({
      name: `recovery-${index + 1}.png`,
      mimeType: 'image/png',
      buffer: Buffer.from(dataUrl.split(',')[1], 'base64'),
    }));
    await ui.locator('input[type=file]').first().setInputFiles(files);
    await ui.locator('.workspace-canvas canvas').waitFor();
    await ui.locator('.workspace-processing').waitFor({ state: 'hidden', timeout: 30000 });
    const autoCanvasSize = await ui
      .locator('.workspace-canvas canvas')
      .evaluate((canvas) => [canvas.width, canvas.height]);
    const dock = ui.getByRole('navigation', { name: '主要工具' });
    await dock.getByRole('button', { name: '拼接', exact: true }).click();
    const bodyText = await ui.locator('body').innerText();
    const noticeText = bodyText
      .split('\n')
      .filter((line) => /接缝|不确定|检查|手动|对齐/.test(line))
      .slice(0, 12);
    const seamCount = synthetic.recoveryTiles.length - 1;
    for (let index = 0; index < seamCount; index++) {
      const input = ui.locator(`#overlap-${index}`);
      await input.evaluate((element, value) => {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value'
        ).set;
        setter.call(element, String(value));
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
      }, synthetic.recoveryCase.trueOverlap);
      await input.press('Tab');
    }
    const expected = [synthetic.recoveryCase.tile[0], synthetic.recoveryCase.fullSize[1]];
    await ui.waitForFunction(
      (expected) => {
        const canvas = document.querySelector('.workspace-canvas canvas');
        return canvas && canvas.width === expected[0] && canvas.height === expected[1];
      },
      expected,
      { timeout: 10000 }
    );
    await dock.getByRole('button', { name: '导出', exact: true }).click();
    const downloadPromise = ui.waitForEvent('download');
    await ui.getByRole('button', { name: '导出并下载', exact: true }).click();
    const download = await downloadPromise;
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const png = Buffer.concat(chunks).toString('base64');
    const exported = await ui.evaluate(async ({ png, expected }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      return {
        size: [image.naturalWidth, image.naturalHeight],
        matches:
          image.naturalWidth === expected[0] &&
          image.naturalHeight === expected[1],
      };
    }, { png, expected });
    await recoveryContext.close();
    return {
      caseId: synthetic.recoveryCase.id,
      type: synthetic.recoveryCase.type,
      durationMs: Date.now() - started,
      autoCanvasSize,
      expectedSize: expected,
      recoveredCanvasSize: expected,
      seamCount,
      noticeText,
      exported,
      pageErrors: errors,
    };
  };

  const runFalseAcceptFlow = async () => {
    const flowContext = await browser.newContext({
      viewport: { width: 1340, height: 900 },
      serviceWorkers: 'block',
    });
    const ui = await flowContext.newPage();
    const errors = [];
    ui.on('pageerror', (error) => errors.push(error.message));
    await ui.goto(URL);
    const files = synthetic.falseAcceptTiles.map((dataUrl, index) => ({
      name: `false-accept-${index + 1}.png`,
      mimeType: 'image/png',
      buffer: Buffer.from(dataUrl.split(',')[1], 'base64'),
    }));
    await ui.locator('input[type=file]').first().setInputFiles(files);
    await ui.locator('.workspace-canvas canvas').waitFor();
    await ui.locator('.workspace-processing').waitFor({ state: 'hidden', timeout: 30000 });
    const dock = ui.getByRole('navigation', { name: '主要工具' });
    await dock.getByRole('button', { name: '拼接', exact: true }).click();
    await ui.getByRole('button', { name: '水平拼接', exact: true }).click();
    await ui.locator('.workspace-processing').waitFor({ state: 'hidden', timeout: 30000 });
    const canvasSize = await ui
      .locator('.workspace-canvas canvas')
      .evaluate((canvas) => [canvas.width, canvas.height]);
    const bodyText = await ui.locator('body').innerText();
    const warningLines = bodyText
      .split('\n')
      .filter((line) => /待检查|不确定|需检查|匹配失败/.test(line))
      .slice(0, 12);
    assert.ok(
      warningLines.length > 0,
      'periodic table ambiguity must be visible in the UI'
    );
    await flowContext.close();
    return {
      caseId: synthetic.falseAcceptCase.id,
      type: synthetic.falseAcceptCase.type,
      axis: synthetic.falseAcceptCase.axis,
      expectedSize: synthetic.falseAcceptCase.fullSize,
      canvasSize,
      dimensionMatches:
        canvasSize[0] === synthetic.falseAcceptCase.fullSize[0] &&
        canvasSize[1] === synthetic.falseAcceptCase.fullSize[1],
      warningLines,
      pageErrors: errors,
    };
  };

  const uiFlows = [await runUiFlow(false), await runUiFlow(true)];
  const recoveryFlow = await runRecoveryFlow();
  const falseAcceptFlow = await runFalseAcceptFlow();
  const report = {
    generatedAt: new Date().toISOString(),
    environment: {
      node: process.version,
      chrome: executablePath || 'Playwright bundled Chromium',
      vite: 'dev server',
    },
    publicDataset: {
      name: 'RopStitch-147 classical pairs',
      source: 'https://github.com/MmelodYy/RopStitch',
      note: 'General natural-image pairs with perspective/parallax; stress test outside Picsew’s pure-translation screenshot target.',
      ...publicSummary,
      results: publicResults,
    },
    syntheticDataset: {
      name: 'Picsew controlled screenshot benchmark',
      note: 'DOM-rendered screenshot tiles with known offsets; includes text, chat, code, tables, settings, products, sparse documents, repeated rows, light/dark, PNG/JPEG, static/dynamic headers, mobile/desktop, horizontal/vertical.',
      ...syntheticSummary,
      caseResults: synthetic.cases,
    },
    uiFlows,
    recoveryFlow,
    falseAcceptFlow,
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(OUT_DIR, 'benchmark-results.json'),
    JSON.stringify(report, null, 2)
  );
  console.log(JSON.stringify({
    publicDataset: {
      pairs: publicSummary.pairs,
      accepted: publicSummary.accepted,
      high: publicSummary.high,
      medium: publicSummary.medium,
      low: publicSummary.low,
      medianMs: publicSummary.medianMs,
      p95Ms: publicSummary.p95Ms,
    },
    syntheticDataset: {
      cases: syntheticSummary.cases,
      seams: syntheticSummary.seams,
      autoSuccess: syntheticSummary.autoSuccess,
      exact: syntheticSummary.exact,
      acceptable: syntheticSummary.acceptable,
      falseAccept: syntheticSummary.falseAccept,
      falseReject: syntheticSummary.falseReject,
      medianMs: syntheticSummary.medianMs,
      p95Ms: syntheticSummary.p95Ms,
      byType: syntheticSummary.byType,
      byOverlap: syntheticSummary.byOverlap,
      worst: syntheticSummary.worst,
    },
    uiFlows,
    recoveryFlow,
    falseAcceptFlow,
    output: path.relative(ROOT, path.join(OUT_DIR, 'benchmark-results.json')),
  }, null, 2));
} finally {
  await browser?.close();
  stopProcessTree(server.pid);
}
