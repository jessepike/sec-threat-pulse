// Where the saved visit lives. IndexedDB, because one read-write transaction is atomic across tabs:
// a save and a "Forget my visit" cannot interleave. Transactions are short and never span a request.
// Where IndexedDB is missing or refused, nothing is saved.

export interface VisitState {
  /** How many times "Forget my visit" has run. It tells a load that was waiting not to save. */
  resets: number;
  visit: string | null;
}

/** Reads the state, lets `step` decide, and writes `next`, all in one transaction. */
export type Transact = <T>(step: (state: VisitState) => { next?: VisitState; out: T }) => Promise<T>;

const DB = "stp-visit";
const STORE = "state";
const KEY = "visit";

export const transact: Transact = async <T>(step: (state: VisitState) => { next?: VisitState; out: T }) => {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = window.indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      let out: T;
      const read = store.get(KEY);
      read.onsuccess = () => {
        const found = read.result as Partial<VisitState> | undefined;
        const r = step({
          resets: typeof found?.resets === "number" ? found.resets : 0,
          visit: typeof found?.visit === "string" ? found.visit : null,
        });
        out = r.out;
        if (r.next) store.put(r.next, KEY);
      };
      // Only a committed transaction counts as done.
      tx.oncomplete = () => resolve(out);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
};
