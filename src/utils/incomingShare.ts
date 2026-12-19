import { openLocalDatabase } from './drafts';
export async function readIncomingShare(): Promise<{
  id: string;
  files: File[];
} | null> {
  const id = new URL(location.href).searchParams.get('share');
  const db = await openLocalDatabase();
  try {
    const share = await new Promise<{
      id: string;
      files: File[];
    } | null>((resolve, reject) => {
      const tx = db.transaction('inbox', 'readonly');
      const store = tx.objectStore('inbox');
      let found: { id: string; files: File[] } | null = null;
      const readOldest = () => {
        const request = store.openCursor();
        let oldest: { id: string; files: File[]; createdAt: number } | null =
          null;
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) {
            if (oldest) found = { id: oldest.id, files: oldest.files };
            return;
          }
          const value = cursor.value;
          if (
            Array.isArray(value.files) &&
            (!oldest || value.createdAt < oldest.createdAt)
          )
            oldest = {
              id: String(cursor.key),
              files: value.files,
              createdAt: value.createdAt,
            };
          cursor.continue();
        };
        // The cursor ends after the final onsuccess; resolve from tx completion.
        tx.addEventListener('complete', () => {
          if (oldest) found = { id: oldest.id, files: oldest.files };
        });
      };
      if (id) {
        const request = store.get(id);
        request.onsuccess = () => {
          if (request.result) found = { id, files: request.result.files };
          else readOldest();
        };
      } else readOldest();
      tx.oncomplete = () => resolve(found);
      tx.onerror = () => reject(tx.error);
    });
    if (id && share?.id !== id) {
      const url = new URL(location.href);
      if (share) url.searchParams.set('share', share.id);
      else url.searchParams.delete('share');
      history.replaceState(null, '', url);
    }
    return share;
  } finally {
    db.close();
  }
}
function fileKey(file: File) {
  return [file.name, file.size, file.type].join('\n');
}

export async function acknowledgeIncomingShare(
  id: string,
  acceptedFiles: File[] = []
): Promise<File[]> {
  const db = await openLocalDatabase();
  try {
    const remaining = await new Promise<File[]>((resolve, reject) => {
      const tx = db.transaction('inbox', 'readwrite');
      const store = tx.objectStore('inbox');
      let remainingFiles: File[] = [];
      const fail = (error: unknown) => {
        try {
          tx.abort();
        } catch {
          // The transaction may already be finished.
        }
        reject(error);
      };
      if (!acceptedFiles.length) {
        try {
          store.delete(id);
        } catch (error) {
          fail(error);
        }
      } else {
        const request = store.get(id);
        request.onsuccess = () => {
          try {
            const record = request.result;
            if (!record || !Array.isArray(record.files)) {
              store.delete(id);
              return;
            }
            const acceptedCounts = new Map<string, number>();
            for (const file of acceptedFiles)
              acceptedCounts.set(
                fileKey(file),
                (acceptedCounts.get(fileKey(file)) ?? 0) + 1
              );
            remainingFiles = record.files.filter((file: File) => {
              const key = fileKey(file);
              const count = acceptedCounts.get(key) ?? 0;
              if (!count) return true;
              acceptedCounts.set(key, count - 1);
              return false;
            });
            if (remainingFiles.length)
              store.put({ ...record, files: remainingFiles }, id);
            else store.delete(id);
          } catch (error) {
            fail(error);
          }
        };
      }
      tx.oncomplete = () => resolve(remainingFiles);
      tx.onabort = tx.onerror = () =>
        reject(tx.error ?? new Error('无法更新本机分享状态'));
    });
    if (!remaining.length) {
      const url = new URL(location.href);
      url.searchParams.delete('share');
      history.replaceState(null, '', url);
    }
    return remaining;
  } finally {
    db.close();
  }
}
