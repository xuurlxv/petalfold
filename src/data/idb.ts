const STORES = ['kv', 'downloads', 'pages'] as const;
export type StoreName = (typeof STORES)[number];
let db: Promise<IDBDatabase> | null = null;
function open() {
  return (db ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('petalfold', 1);
    r.onupgradeneeded = () => STORES.forEach(s => r.result.createObjectStore(s));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => { db = null; reject(r.error); };
  }));
}
async function run<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await open();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result as T);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
export const get = <T>(s: StoreName, k: string) => run<T | undefined>(s, 'readonly', o => o.get(k));
export const put = (s: StoreName, k: string, v: unknown) => run(s, 'readwrite', o => o.put(v, k));
export const del = (s: StoreName, k: string) => run(s, 'readwrite', o => o.delete(k));
export const all = <T>(s: StoreName) => run<T[]>(s, 'readonly', o => o.getAll());
export const keys = (s: StoreName) => run<string[]>(s, 'readonly', o => o.getAllKeys());
