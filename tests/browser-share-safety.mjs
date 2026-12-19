import assert from 'node:assert/strict';
import { spawnNpm, stopProcessTree } from './spawnNpm.mjs';
import { chromium } from 'playwright';

const server = spawnNpm(
  [
    'run',
    'dev',
    '--',
    '--host',
    '127.0.0.1',
    '--port',
    '4179',
    '--strictPort',
  ],
  { stdio: 'ignore', detached: true }
);
server.unref();
let browser;
try {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch('http://127.0.0.1:4179/')).ok) {
        ready = true;
        break;
      }
    } catch {
      /* waiting for Vite */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  assert.ok(ready, 'Vite dev server was not ready');
  browser = await chromium.launch({
    headless: true,
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
  });

  const busyContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  const busyPage = await busyContext.newPage();
  await busyPage.goto('http://127.0.0.1:4179/');
  const images = await busyPage.evaluate(() => {
    const make = (color) => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 480;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 320, 480);
      return canvas.toDataURL().split(',')[1];
    };
    return { first: make('#dcfce7'), second: make('#dbeafe') };
  });
  await busyPage.evaluate(() => {
    window.__originalDecode = HTMLImageElement.prototype.decode;
    window.__releaseDecode = null;
    HTMLImageElement.prototype.decode = function (...args) {
      if (!window.__delayNextDecode)
        return window.__originalDecode.apply(this, args);
      window.__delayNextDecode = false;
      return new Promise((resolve, reject) => {
        window.__releaseDecode = () =>
          window.__originalDecode.apply(this, args).then(resolve, reject);
      });
    };
    window.__delayNextDecode = true;
  });
  await busyPage.locator('input[type=file]').first().setInputFiles({
    name: 'first.png',
    mimeType: 'image/png',
    buffer: Buffer.from(images.first, 'base64'),
  });
  await busyPage.waitForFunction(() => typeof window.__releaseDecode === 'function');
  await busyPage.evaluate((second) => {
    window.__nativeFinished = false;
    window.AndroidApp = {
      listSharedImages: () => JSON.stringify([{ index: 0, mime: 'image/png' }]),
      readSharedImage: () => second,
      finishSharedImport: () => {
        window.__nativeFinished = true;
      },
    };
    window.dispatchEvent(new Event('picsew-share-ready'));
  }, images.second);
  await busyPage.waitForTimeout(150);
  assert.equal(
    await busyPage.evaluate(() => window.__nativeFinished),
    false,
    'a share received during another import must wait instead of being dropped'
  );
  await busyPage.evaluate(() => window.__releaseDecode());
  await busyPage.getByText('2 张图片', { exact: true }).waitFor();
  await busyPage.waitForFunction(() => window.__nativeFinished === true);
  await busyPage.evaluate(() => {
    HTMLImageElement.prototype.decode = window.__originalDecode;
    delete window.__originalDecode;
    delete window.__releaseDecode;
    delete window.__delayNextDecode;
    delete window.AndroidApp;
  });
  await busyContext.close();
  console.log('PASS: a share received during a busy import is queued and imported');

  const shareContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  const sharePage = await shareContext.newPage();
  await sharePage.goto('http://127.0.0.1:4179/');
  const valid = await sharePage.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fee2e2';
    ctx.fillRect(0, 0, 320, 480);
    return canvas.toDataURL().split(',')[1];
  });
  await sharePage.evaluate(async (data) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('picsew-local', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('inbox', 'readwrite');
      tx.objectStore('inbox').put(
        {
          files: [
            new File([blob], 'valid.png', { type: 'image/png', lastModified: 1 }),
            new File(['<svg></svg>'], 'invalid.svg', {
              type: 'image/svg+xml',
              lastModified: 2,
            }),
          ],
          createdAt: Date.now(),
        },
        'partial-share'
      );
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, valid);
  await sharePage.goto('http://127.0.0.1:4179/?share=partial-share');
  await sharePage.locator('.workspace-canvas canvas').waitFor();
  const pending = sharePage.getByRole('complementary', { name: '分享文件待处理' });
  await pending.waitFor();
  const remaining = await sharePage.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('picsew-local', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const names = await new Promise((resolve, reject) => {
      const tx = db.transaction('inbox', 'readonly');
      const request = tx.objectStore('inbox').get('partial-share');
      tx.oncomplete = () => resolve(request.result.files.map((file) => file.name));
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return names;
  });
  assert.deepEqual(
    remaining,
    ['invalid.svg'],
    'a partial share import must retain only the rejected files'
  );
  assert.equal(
    new URL(sharePage.url()).searchParams.get('share'),
    'partial-share',
    'the share URL remains retryable while rejected files are pending'
  );
  await sharePage.getByRole('button', { name: '忽略失败文件', exact: true }).click();
  await pending.waitFor({ state: 'hidden' });
  assert.equal(
    new URL(sharePage.url()).searchParams.has('share'),
    false,
    'ignoring rejected files clears the share URL'
  );
  const inboxCount = await sharePage.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('picsew-local', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const count = await new Promise((resolve, reject) => {
      const tx = db.transaction('inbox', 'readonly');
      const request = tx.objectStore('inbox').count();
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return count;
  });
  assert.equal(inboxCount, 0);
  await shareContext.close();
  console.log('PASS: partial share imports retain rejected files until explicitly ignored');

  const staleContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  const stalePage = await staleContext.newPage();
  await stalePage.goto('http://127.0.0.1:4179/');
  await stalePage.evaluate(async (data) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('picsew-local', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('inbox', 'readwrite');
      tx.objectStore('inbox').put(
        {
          files: [new File([blob], 'recoverable.png', { type: 'image/png' })],
          createdAt: Date.now(),
        },
        'recoverable-share'
      );
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, valid);
  await stalePage.goto('http://127.0.0.1:4179/?share=missing-share');
  await stalePage.locator('.workspace-canvas canvas').waitFor();
  await stalePage.waitForFunction(
    () => !new URL(location.href).searchParams.has('share')
  );
  await staleContext.close();
  console.log('PASS: a stale share ID falls back to the oldest pending batch');

  const ackContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  await ackContext.addInitScript(() => {
    window.__failAckDelete = true;
    const originalDelete = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (...args) {
      if (window.__failAckDelete) {
        window.__failAckDelete = false;
        throw new DOMException('Simulated storage failure', 'QuotaExceededError');
      }
      return originalDelete.apply(this, args);
    };
  });
  const ackPage = await ackContext.newPage();
  await ackPage.goto('http://127.0.0.1:4179/');
  await ackPage.evaluate(async (data) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('picsew-local', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('inbox', 'readwrite');
      tx.objectStore('inbox').put(
        {
          files: [new File([blob], 'ack.png', { type: 'image/png' })],
          createdAt: Date.now(),
        },
        'ack-share'
      );
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, valid);
  await ackPage.goto('http://127.0.0.1:4179/?share=ack-share');
  const ackRetry = ackPage.getByRole('complementary', {
    name: '分享状态同步失败',
  });
  await ackRetry.waitFor();
  await ackPage.getByText('1 张图片', { exact: true }).waitFor();
  await ackPage.getByRole('button', { name: '重试同步', exact: true }).click();
  await ackRetry.waitFor({ state: 'hidden' });
  assert.equal(
    new URL(ackPage.url()).searchParams.has('share'),
    false,
    'retrying acknowledgement removes the completed share URL'
  );
  await ackContext.close();
  console.log('PASS: failed share acknowledgement can be retried without reimporting');

  const ignoreAckContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  await ignoreAckContext.addInitScript(() => {
    window.__failInboxPut = location.search.includes('share=ignore-ack-share');
    const originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'inbox' && window.__failInboxPut) {
        window.__failInboxPut = false;
        throw new DOMException('Simulated storage failure', 'QuotaExceededError');
      }
      return originalPut.apply(this, args);
    };
  });
  const ignoreAckPage = await ignoreAckContext.newPage();
  await ignoreAckPage.goto('http://127.0.0.1:4179/');
  await ignoreAckPage.evaluate(async (data) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('picsew-local', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const blob = await (await fetch(`data:image/png;base64,${data}`)).blob();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('inbox', 'readwrite');
      tx.objectStore('inbox').put(
        {
          files: [
            new File([blob], 'accepted.png', { type: 'image/png' }),
            new File(['<svg></svg>'], 'rejected.svg', {
              type: 'image/svg+xml',
            }),
          ],
          createdAt: Date.now(),
        },
        'ignore-ack-share'
      );
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, valid);
  await ignoreAckPage.goto('http://127.0.0.1:4179/?share=ignore-ack-share');
  const ignoreAckRetry = ignoreAckPage.getByRole('complementary', {
    name: '分享状态同步失败',
  });
  await ignoreAckRetry.waitFor();
  assert.equal(
    await ignoreAckPage
      .getByRole('complementary', { name: '分享文件待处理' })
      .count(),
    0,
    'share retry and pending-file actions must share one notification'
  );
  await ignoreAckPage
    .getByRole('button', { name: '忽略失败文件', exact: true })
    .click();
  await ignoreAckRetry.waitFor({ state: 'hidden' });
  await ignoreAckPage.getByText('1 张图片', { exact: true }).waitFor();
  assert.equal(
    new URL(ignoreAckPage.url()).searchParams.has('share'),
    false,
    'ignoring rejected files after an acknowledgement failure clears the whole batch'
  );
  const ignoreInboxCount = await ignoreAckPage.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('picsew-local', 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const count = await new Promise((resolve, reject) => {
      const tx = db.transaction('inbox', 'readonly');
      const request = tx.objectStore('inbox').count();
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return count;
  });
  assert.equal(ignoreInboxCount, 0);
  await ignoreAckContext.close();
  console.log('PASS: ignoring rejected files clears a failed acknowledgement batch');

  const nativeContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  await nativeContext.addInitScript(
    ({ first, second }) => {
      window.__nativeBatches = [
        {
          id: 'batch-a',
          items: [{ data: first }, { data: '' }],
          receivedCount: 11,
          truncatedCount: 9,
          unreadableCount: 1,
        },
        {
          id: 'batch-b',
          items: [{ data: second }],
          receivedCount: 1,
          truncatedCount: 0,
          unreadableCount: 0,
        },
      ];
      window.__nativeFinishCalls = [];
      window.AndroidApp = {
        listSharedImages: () => {
          let global = 0;
          return JSON.stringify(
            window.__nativeBatches.flatMap((batch) =>
              batch.items.map((item, batchIndex) => ({
                batchId: batch.id,
                index: global++,
                batchIndex,
                mime: 'image/png',
                receivedCount: batch.receivedCount,
                truncatedCount: batch.truncatedCount,
                unreadableCount: batch.unreadableCount,
              }))
            )
          );
        },
        readSharedBatchImage: (batchId, index) =>
          window.__nativeBatches.find((batch) => batch.id === batchId)?.items[
            index
          ]?.data || '',
        finishSharedBatch: (batchId, indicesJson) => {
          const indices = JSON.parse(indicesJson);
          window.__nativeFinishCalls.push({ batchId, indices });
          const batchIndex = window.__nativeBatches.findIndex(
            (batch) => batch.id === batchId
          );
          if (batchIndex < 0) return;
          let removed = false;
          if (!indices.length) {
            window.__nativeBatches.splice(batchIndex, 1);
            removed = true;
          } else {
            const batch = window.__nativeBatches[batchIndex];
            for (const index of [...indices].sort((a, b) => b - a))
              batch.items.splice(index, 1);
            if (!batch.items.length) {
              window.__nativeBatches.splice(batchIndex, 1);
              removed = true;
            }
          }
          if (removed && window.__nativeBatches.length)
            queueMicrotask(() =>
              window.dispatchEvent(new Event('picsew-share-ready'))
            );
        },
      };
    },
    { first: images.first, second: images.second }
  );
  const nativePage = await nativeContext.newPage();
  await nativePage.goto('http://127.0.0.1:4179/');
  const nativePending = nativePage.getByRole('complementary', {
    name: '分享文件待处理',
  });
  await nativePending.waitFor();
  await nativePage.getByText('1 张图片', { exact: true }).waitFor();
  assert.match(
    await nativePending.textContent(),
    /超过 10 张.*无法读取/,
    'native truncation and unreadable counts remain visible after partial import'
  );
  assert.deepEqual(
    await nativePage.evaluate(() => window.__nativeFinishCalls),
    [{ batchId: 'batch-a', indices: [0] }],
    'only the accepted native attachment is removed from a partial batch'
  );
  await nativePage.getByRole('button', { name: '忽略失败文件', exact: true }).click();
  await nativePage.getByText('2 张图片', { exact: true }).waitFor();
  assert.deepEqual(
    await nativePage.evaluate(() => window.__nativeFinishCalls),
    [
      { batchId: 'batch-a', indices: [0] },
      { batchId: 'batch-a', indices: [] },
      { batchId: 'batch-b', indices: [] },
    ],
    'native batches are consumed independently and the next batch is recovered'
  );
  await nativeContext.close();
  console.log('PASS: native share batches isolate failures and report truncation');

  const recoveryContext = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
  });
  await recoveryContext.addInitScript(() => {
    window.__discardedPendingSave = false;
    window.AndroidApp = {
      getPendingSave: () =>
        JSON.stringify({ id: 'pending-1', name: 'old-export.pdf' }),
      discardPendingSave: () => {
        window.__discardedPendingSave = true;
      },
    };
  });
  const recoveryPage = await recoveryContext.newPage();
  await recoveryPage.goto('http://127.0.0.1:4179/');
  const recovery = recoveryPage.getByRole('complementary', {
    name: '未完成的系统保存',
  });
  await recovery.waitFor();
  await recoveryPage.getByText('old-export.pdf', { exact: false }).waitFor();
  await recoveryPage
    .getByRole('button', { name: '放弃未完成保存', exact: true })
    .click();
  await recovery.waitFor({ state: 'hidden' });
  assert.equal(
    await recoveryPage.evaluate(() => window.__discardedPendingSave),
    true
  );
  await recoveryContext.close();
  console.log('PASS: an interrupted native save can be explicitly discarded');
} finally {
  await browser?.close();
  stopProcessTree(server.pid);
}
