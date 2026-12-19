import type { EditorProject } from './project';
import { LOCAL_DB_SCHEMA } from './localDbSchema';
interface StoredProject {
  version: 1;
  savedAt: number;
  project: EditorProject;
  blobs: Record<string, Blob>;
}
export function openLocalDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(LOCAL_DB_SCHEMA.name, LOCAL_DB_SCHEMA.version);
    request.onupgradeneeded = () => {
      for (const store of LOCAL_DB_SCHEMA.stores)
        request.result.createObjectStore(store);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function transaction<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openLocalDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('projects', mode);
    const request = action(tx.objectStore('projects'));
    tx.oncomplete = () => {
      db.close();
      resolve(request.result);
    };
    tx.onabort = tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('无法保存本地草稿'));
    };
  });
}
let queue: Promise<unknown> = Promise.resolve();
export function saveDraft(project: EditorProject): Promise<void> {
  const snapshot = structuredClone(project);
  // Start every Blob read before queuing. The editor may revoke an unused URL
  // as soon as the project changes, but an already-started fetch keeps its blob.
  const requests = new Map<string, Promise<Blob>>();
  for (const image of snapshot.images)
    if (!requests.has(image.src))
      requests.set(
        image.src,
        fetch(image.src).then((response) => {
          if (!response.ok) throw new Error('无法读取草稿图片');
          return response.blob();
        })
      );
  const blobsPromise = Promise.all(
    [...requests].map(async ([src, request]) => [src, await request] as const)
  ).then((entries) => Object.fromEntries(entries));
  // A previous write may keep this operation queued after a Blob read fails.
  // Mark the early rejection as handled; the queued operation still awaits it.
  void blobsPromise.catch(() => {});
  const operation = queue
    .catch(() => {})
    .then(async () => {
      const blobs = await blobsPromise;
      await transaction('readwrite', (store) =>
        store.put(
          {
            version: 1,
            savedAt: Date.now(),
            project: snapshot,
            blobs,
          } satisfies StoredProject,
          'current'
        )
      );
    });
  queue = operation;
  return operation;
}
export async function loadDraft(): Promise<{
  project: EditorProject;
  savedAt: number;
} | null> {
  const stored = await transaction<StoredProject | undefined>(
    'readonly',
    (store) => store.get('current')
  );
  if (!stored || stored.version !== 1) return null;
  const urls = new Map<string, string>();
  for (const [key, blob] of Object.entries(stored.blobs))
    urls.set(key, URL.createObjectURL(blob));
  return {
    savedAt: stored.savedAt,
    project: {
      ...stored.project,
      images: stored.project.images.map((image) => ({
        ...image,
        src: urls.get(image.src) ?? image.src,
      })),
    },
  };
}
export function deleteDraft(): Promise<void> {
  // A slower earlier save must never recreate a draft after it was deleted.
  const operation = queue
    .catch(() => {})
    .then(async () => {
      await transaction('readwrite', (store) => store.delete('current'));
    });
  queue = operation;
  return operation;
}
