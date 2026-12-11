import { getMedalRank, HackLabDevPack, mergeDevPacks, PackMedalResult } from './schema';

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

export interface StoredDrillProgress {
  solved: boolean;
  attempts: number;
  solvedAt?: string;
}

export interface StoredPackState {
  pack: HackLabDevPack | null;
  hdlProgress: Record<string, StoredLevelProgress>;
  asmProgress: Record<string, StoredLevelProgress>;
  drillProgress: Record<string, StoredDrillProgress>;
}

export interface ProgressBackupFile {
  format: 'hacklab-progress-backup';
  version: 1;
  exportedAt: string;
  hdlProgress: Record<string, StoredLevelProgress>;
  asmProgress: Record<string, StoredLevelProgress>;
  drillProgress?: Record<string, StoredDrillProgress>;
}

export interface ImportProgressResult {
  ok: boolean;
  error?: string;
  hdlProgress?: Record<string, StoredLevelProgress>;
  asmProgress?: Record<string, StoredLevelProgress>;
  drillProgress?: Record<string, StoredDrillProgress>;
  importedCount?: number;
}

const DB_NAME = 'hacklab-studio-local-db';
const DB_VERSION = 1;
const STORE_PACK = 'pack';
const STORE_PROGRESS = 'progress';
const ACTIVE_PACK_KEY = 'active-pack';

// In-memory fallback for environments without IndexedDB (e.g. Node unit tests)
const memoryPackStore = new Map<string, HackLabDevPack>();
const memoryProgressStore = new Map<string, StoredLevelProgress | StoredDrillProgress>();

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
    const drillProgress: Record<string, StoredDrillProgress> = {};
    for (const [k, v] of memoryProgressStore.entries()) {
      if (k.startsWith('hdl:')) hdlProgress[k.slice(4)] = v as StoredLevelProgress;
      else if (k.startsWith('asm:')) asmProgress[k.slice(4)] = v as StoredLevelProgress;
      else if (k.startsWith('drill:')) drillProgress[k.slice(6)] = v as StoredDrillProgress;
    }
    return { pack, hdlProgress, asmProgress, drillProgress };
  }

  const db = await openDatabase();
  try {
    const pack = (await idbGet<HackLabDevPack>(db, STORE_PACK, ACTIVE_PACK_KEY)) ?? null;
    const allProg = await idbGetAllEntries<StoredLevelProgress | StoredDrillProgress>(
      db,
      STORE_PROGRESS
    );
    const hdlProgress: Record<string, StoredLevelProgress> = {};
    const asmProgress: Record<string, StoredLevelProgress> = {};
    const drillProgress: Record<string, StoredDrillProgress> = {};
    for (const [k, v] of allProg) {
      if (k.startsWith('hdl:')) hdlProgress[k.slice(4)] = v as StoredLevelProgress;
      else if (k.startsWith('asm:')) asmProgress[k.slice(4)] = v as StoredLevelProgress;
      else if (k.startsWith('drill:')) drillProgress[k.slice(6)] = v as StoredDrillProgress;
    }
    return { pack, hdlProgress, asmProgress, drillProgress };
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

export async function saveDrillProgress(
  drillId: string,
  progress: StoredDrillProgress
): Promise<void> {
  const key = `drill:${drillId}`;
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

const VALID_MEDALS = new Set<PackMedalResult>(['none', 'bronze', 'silver', 'gold', 'master']);

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function sanitizeProgressEntry(raw: unknown): StoredLevelProgress | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.solved !== 'boolean') return null;
  if (typeof raw.bestScore !== 'number' || !Number.isFinite(raw.bestScore)) return null;
  if (typeof raw.medal !== 'string' || !VALID_MEDALS.has(raw.medal as PackMedalResult)) return null;

  const attempts =
    typeof raw.attempts === 'number' && Number.isFinite(raw.attempts) && raw.attempts >= 0
      ? Math.floor(raw.attempts)
      : 0;

  const entry: StoredLevelProgress = {
    solved: raw.solved,
    bestScore: Math.max(0, Math.min(100, raw.bestScore)),
    medal: raw.medal as PackMedalResult,
    attempts,
  };

  if (typeof raw.code === 'string') entry.code = raw.code;
  if (typeof raw.bestPrimaryMetric === 'number' && Number.isFinite(raw.bestPrimaryMetric)) {
    entry.bestPrimaryMetric = raw.bestPrimaryMetric;
  }
  if (typeof raw.bestSecondaryMetric === 'number' && Number.isFinite(raw.bestSecondaryMetric)) {
    entry.bestSecondaryMetric = raw.bestSecondaryMetric;
  }
  if (typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)) {
    entry.updatedAt = raw.updatedAt;
  }
  return entry;
}

function parseProgressRecord(
  raw: unknown,
  label: string
): { ok: true; map: Record<string, StoredLevelProgress> } | { ok: false; error: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: `Backup field '${label}' must be an object.` };
  }
  const map: Record<string, StoredLevelProgress> = {};
  for (const [levelId, val] of Object.entries(raw)) {
    const clean = sanitizeProgressEntry(val);
    if (!clean) {
      return { ok: false, error: `Invalid progress entry for '${levelId}' in '${label}'.` };
    }
    map[levelId] = clean;
  }
  return { ok: true, map };
}

function pickBetterLowerMetric(a?: number, b?: number): number | undefined {
  const aOk = typeof a === 'number' && Number.isFinite(a);
  const bOk = typeof b === 'number' && Number.isFinite(b);
  if (aOk && bOk) return Math.min(a, b);
  if (aOk) return a;
  if (bOk) return b;
  return undefined;
}

function mergeProgressEntry(
  existing: StoredLevelProgress,
  incoming: StoredLevelProgress
): StoredLevelProgress {
  const existingTs = existing.updatedAt ?? 0;
  const incomingTs = incoming.updatedAt ?? 0;

  let code: string | undefined;
  if (incoming.code !== undefined && existing.code !== undefined) {
    code = incomingTs >= existingTs ? incoming.code : existing.code;
  } else {
    code = incoming.code ?? existing.code;
  }

  const bestPrimaryMetric = pickBetterLowerMetric(
    existing.bestPrimaryMetric,
    incoming.bestPrimaryMetric
  );
  const bestSecondaryMetric = pickBetterLowerMetric(
    existing.bestSecondaryMetric,
    incoming.bestSecondaryMetric
  );
  const maxTs = Math.max(existingTs, incomingTs);

  return {
    ...(code !== undefined ? { code } : {}),
    solved: existing.solved || incoming.solved,
    bestScore: Math.max(existing.bestScore, incoming.bestScore),
    medal:
      getMedalRank(incoming.medal) > getMedalRank(existing.medal)
        ? incoming.medal
        : existing.medal,
    ...(bestPrimaryMetric !== undefined ? { bestPrimaryMetric } : {}),
    ...(bestSecondaryMetric !== undefined ? { bestSecondaryMetric } : {}),
    attempts: Math.max(existing.attempts, incoming.attempts),
    ...(maxTs > 0 ? { updatedAt: maxTs } : {}),
  };
}

function mergeProgressMaps(
  existing: Record<string, StoredLevelProgress>,
  incoming: Record<string, StoredLevelProgress>
): Record<string, StoredLevelProgress> {
  const out: Record<string, StoredLevelProgress> = { ...existing };
  for (const [id, entry] of Object.entries(incoming)) {
    out[id] = out[id] ? mergeProgressEntry(out[id], entry) : entry;
  }
  return out;
}

function sanitizeDrillProgressEntry(raw: unknown): StoredDrillProgress | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.solved !== 'boolean') return null;
  const attempts =
    typeof raw.attempts === 'number' && Number.isFinite(raw.attempts) && raw.attempts >= 0
      ? Math.floor(raw.attempts)
      : 0;
  const entry: StoredDrillProgress = {
    solved: raw.solved,
    attempts,
  };
  if (typeof raw.solvedAt === 'string' && raw.solvedAt.trim().length > 0) {
    entry.solvedAt = raw.solvedAt;
  }
  return entry;
}

function parseDrillProgressRecord(
  raw: unknown
): { ok: true; map: Record<string, StoredDrillProgress> } | { ok: false; error: string } {
  if (raw === undefined) {
    return { ok: true, map: {} };
  }
  if (!isPlainRecord(raw)) {
    return { ok: false, error: "Backup field 'drillProgress' must be an object." };
  }
  const map: Record<string, StoredDrillProgress> = {};
  for (const [drillId, val] of Object.entries(raw)) {
    const clean = sanitizeDrillProgressEntry(val);
    if (!clean) {
      return { ok: false, error: `Invalid drill progress entry for '${drillId}'.` };
    }
    map[drillId] = clean;
  }
  return { ok: true, map };
}

function mergeDrillProgressMaps(
  existing: Record<string, StoredDrillProgress>,
  incoming: Record<string, StoredDrillProgress>
): Record<string, StoredDrillProgress> {
  const out: Record<string, StoredDrillProgress> = { ...existing };
  for (const [id, entry] of Object.entries(incoming)) {
    const prev = out[id];
    if (!prev) {
      out[id] = entry;
    } else {
      const solvedAt = entry.solvedAt ?? prev.solvedAt;
      out[id] = {
        solved: prev.solved || entry.solved,
        attempts: Math.max(prev.attempts, entry.attempts),
        ...(solvedAt ? { solvedAt } : {}),
      };
    }
  }
  return out;
}

async function replaceAllProgressInStorage(
  hdlProgress: Record<string, StoredLevelProgress>,
  asmProgress: Record<string, StoredLevelProgress>,
  drillProgress: Record<string, StoredDrillProgress>
): Promise<void> {
  if (!hasIndexedDB()) {
    memoryProgressStore.clear();
    for (const [id, entry] of Object.entries(hdlProgress)) {
      memoryProgressStore.set(`hdl:${id}`, entry);
    }
    for (const [id, entry] of Object.entries(asmProgress)) {
      memoryProgressStore.set(`asm:${id}`, entry);
    }
    for (const [id, entry] of Object.entries(drillProgress)) {
      memoryProgressStore.set(`drill:${id}`, entry);
    }
    return;
  }

  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PROGRESS, 'readwrite');
      const store = tx.objectStore(STORE_PROGRESS);
      store.clear();
      for (const [id, entry] of Object.entries(hdlProgress)) {
        store.put(entry, `hdl:${id}`);
      }
      for (const [id, entry] of Object.entries(asmProgress)) {
        store.put(entry, `asm:${id}`);
      }
      for (const [id, entry] of Object.entries(drillProgress)) {
        store.put(entry, `drill:${id}`);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function exportProgressBackup(): Promise<string> {
  const { hdlProgress, asmProgress, drillProgress } = await loadStoredPackState();
  const payload: ProgressBackupFile = {
    format: 'hacklab-progress-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    hdlProgress,
    asmProgress,
    drillProgress,
  };
  return JSON.stringify(payload, null, 2);
}

export async function importProgressBackup(
  jsonText: string,
  mode: 'merge' | 'replace'
): Promise<ImportProgressResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax in progress backup file.' };
  }

  if (!isPlainRecord(parsed)) {
    return { ok: false, error: 'Progress backup must be a JSON object.' };
  }
  if (parsed.format !== 'hacklab-progress-backup') {
    return {
      ok: false,
      error: "Unrecognized backup format (expected format: 'hacklab-progress-backup').",
    };
  }
  if (parsed.version !== 1) {
    return { ok: false, error: `Unsupported progress backup version: ${String(parsed.version)}.` };
  }

  const parsedHdl = parseProgressRecord(parsed.hdlProgress, 'hdlProgress');
  if (!parsedHdl.ok) return { ok: false, error: parsedHdl.error };
  const parsedAsm = parseProgressRecord(parsed.asmProgress, 'asmProgress');
  if (!parsedAsm.ok) return { ok: false, error: parsedAsm.error };
  const parsedDrills = parseDrillProgressRecord(parsed.drillProgress);
  if (!parsedDrills.ok) return { ok: false, error: parsedDrills.error };

  const importedCount =
    Object.keys(parsedHdl.map).length +
    Object.keys(parsedAsm.map).length +
    Object.keys(parsedDrills.map).length;

  let finalHdl: Record<string, StoredLevelProgress>;
  let finalAsm: Record<string, StoredLevelProgress>;
  let finalDrills: Record<string, StoredDrillProgress>;

  if (mode === 'merge') {
    const existing = await loadStoredPackState();
    finalHdl = mergeProgressMaps(existing.hdlProgress, parsedHdl.map);
    finalAsm = mergeProgressMaps(existing.asmProgress, parsedAsm.map);
    finalDrills = mergeDrillProgressMaps(existing.drillProgress, parsedDrills.map);
  } else {
    finalHdl = parsedHdl.map;
    finalAsm = parsedAsm.map;
    finalDrills = parsedDrills.map;
  }

  await replaceAllProgressInStorage(finalHdl, finalAsm, finalDrills);
  return {
    ok: true,
    hdlProgress: finalHdl,
    asmProgress: finalAsm,
    drillProgress: finalDrills,
    importedCount,
  };
}
