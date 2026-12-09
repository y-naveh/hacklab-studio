import { HackLabDevPack, mergeDevPacks, PackMedalResult } from './schema';

export interface StoredLevelProgress {
  code?: string;
  solved: boolean;
  bestScore: number;
  medal: PackMedalResult;
  bestPrimaryMetric?: number; // gateCost (HDL) or size (ASM)
  bestSecondaryMetric?: number; // criticalDepth (HDL) or cycles (ASM)
  attempts: number;
  updatedAt?: number;
}

export interface StoredPackState {
  pack: HackLabDevPack | null;
  hdlProgress: Record<string, StoredLevelProgress>;
  asmProgress: Record<string, StoredLevelProgress>;
}

const DB_NAME = 'hacklab-studio-local-db';
const DB_VERSION = 1;
const STORE_PACK = 'pack';
const STORE_PROGRESS = 'progress';
const ACTIVE_PACK_KEY = 'active-pack';

// In-memory fallback for environments without IndexedDB (e.g. Node unit tests)
const memoryPackStore = new Map<string, HackLabDevPack>();
const memoryProgressStore = new Map<string, StoredLevelProgress>();

function hasIndexedDB(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PACK)) {
        db.createObjectStore(STORE_PACK);
      }
      if (!db.objectStoreNames.contains(STORE_PROGRESS)) {
        db.createObjectStore(STORE_PROGRESS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB.'));
  });
}

function idbGet<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

function idbPut(db: IDBDatabase, storeName: string, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbDelete(db: IDBDatabase, storeName: string, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbClear(db: IDBDatabase, storeName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbGetAllEntries<T>(db: IDBDatabase, storeName: string): Promise<Array<[string, T]>> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const entries: Array<[string, T]> = [];
    const cursorReq = store.openCursor();
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (cursor) {
        entries.push([String(cursor.key), cursor.value as T]);
        cursor.continue();
      } else {
        resolve(entries);
      }
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  });
}

export async function loadStoredPackState(): Promise<StoredPackState> {
  if (!hasIndexedDB()) {
    const pack = memoryPackStore.get(ACTIVE_PACK_KEY) ?? null;
    const hdlProgress: Record<string, StoredLevelProgress> = {};
    const asmProgress: Record<string, StoredLevelProgress> = {};
    for (const [k, v] of memoryProgressStore.entries()) {
      if (k.startsWith('hdl:')) hdlProgress[k.slice(4)] = v;
      else if (k.startsWith('asm:')) asmProgress[k.slice(4)] = v;
    }
    return { pack, hdlProgress, asmProgress };
  }

  const db = await openDatabase();
  try {
    const pack = (await idbGet<HackLabDevPack>(db, STORE_PACK, ACTIVE_PACK_KEY)) ?? null;
    const allProg = await idbGetAllEntries<StoredLevelProgress>(db, STORE_PROGRESS);
    const hdlProgress: Record<string, StoredLevelProgress> = {};
    const asmProgress: Record<string, StoredLevelProgress> = {};
    for (const [k, v] of allProg) {
      if (k.startsWith('hdl:')) hdlProgress[k.slice(4)] = v;
      else if (k.startsWith('asm:')) asmProgress[k.slice(4)] = v;
    }
    return { pack, hdlProgress, asmProgress };
  } finally {
    db.close();
  }
}

export async function importAndMergePack(incoming: HackLabDevPack): Promise<HackLabDevPack> {
  if (!hasIndexedDB()) {
    const existing = memoryPackStore.get(ACTIVE_PACK_KEY) ?? null;
    const merged = mergeDevPacks(existing, incoming);
    memoryPackStore.set(ACTIVE_PACK_KEY, merged);
    return merged;
  }

  const db = await openDatabase();
  try {
    const existing = (await idbGet<HackLabDevPack>(db, STORE_PACK, ACTIVE_PACK_KEY)) ?? null;
    const merged = mergeDevPacks(existing, incoming);
    await idbPut(db, STORE_PACK, ACTIVE_PACK_KEY, merged);
    return merged;
  } finally {
    db.close();
  }
}

export async function saveLevelProgress(
  domain: 'hdl' | 'asm',
  levelId: string,
  progress: StoredLevelProgress
): Promise<void> {
  const key = `${domain}:${levelId}`;
  if (!hasIndexedDB()) {
    memoryProgressStore.set(key, progress);
    return;
  }

  const db = await openDatabase();
  try {
    await idbPut(db, STORE_PROGRESS, key, progress);
  } finally {
    db.close();
  }
}

export async function removeLoadedPack(clearProgress: boolean): Promise<void> {
  if (!hasIndexedDB()) {
    memoryPackStore.delete(ACTIVE_PACK_KEY);
    if (clearProgress) memoryProgressStore.clear();
    return;
  }

  const db = await openDatabase();
  try {
    await idbDelete(db, STORE_PACK, ACTIVE_PACK_KEY);
    if (clearProgress) {
      await idbClear(db, STORE_PROGRESS);
    }
  } finally {
    db.close();
  }
}

export function resetMemoryPackStorageForTests(): void {
  memoryPackStore.clear();
  memoryProgressStore.clear();
}
