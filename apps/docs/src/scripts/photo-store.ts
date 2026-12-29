/** Keeps the collected photos in this browser, so that they survive a reload and the next visit. */
import type { CollectedPhoto } from '../lib/photo-set';

const DATABASE = 'stillscan-photos';
const STORE = 'photos';

const finished = <TValue>(request: IDBRequest<TValue>): Promise<TValue> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const open = (): Promise<IDBDatabase> => {
  const request = indexedDB.open(DATABASE, 1);
  request.onupgradeneeded = () =>
    request.result.createObjectStore(STORE, { keyPath: 'id' });
  return finished(request);
};

/** Resolves once it is on the disk, not when it was only asked for. */
const write = async (work: (store: IDBObjectStore) => void): Promise<void> => {
  const database = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
      work(transaction.objectStore(STORE));
    });
  } finally {
    database.close();
  }
};

/** The oldest first. */
export const loadPhotos = async (): Promise<readonly CollectedPhoto[]> => {
  const database = await open();
  try {
    const photos = await finished<CollectedPhoto[]>(
      database.transaction(STORE).objectStore(STORE).getAll(),
    );
    return photos.sort((a, b) => a.takenAt - b.takenAt);
  } finally {
    database.close();
  }
};

export const savePhoto = (photo: CollectedPhoto): Promise<void> =>
  write((store) => store.put(photo));

export const deletePhoto = (id: string): Promise<void> =>
  write((store) => store.delete(id));

export const deleteAllPhotos = (): Promise<void> =>
  write((store) => store.clear());
