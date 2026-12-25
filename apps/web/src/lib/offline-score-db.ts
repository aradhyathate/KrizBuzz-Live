import type { ScorecardDto } from '@krikbuzz/contracts';

const DB_NAME = 'krikbuzz-offline-v1';
const STORE_NAME = 'scorecards';

export interface OfflineScorecardRecord {
  matchId: string;
  title: string;
  venue: string;
  scorecard: ScorecardDto;
  lastSeq: number;
  savedAt: string;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'matchId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveOfflineScorecard(record: OfflineScorecardRecord): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function readOfflineScorecard(
  matchId: string,
): Promise<OfflineScorecardRecord | null> {
  if (typeof indexedDB === 'undefined') return null;
  const db = await openDb();
  const result = await new Promise<OfflineScorecardRecord | null>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(matchId);
    req.onsuccess = () => resolve((req.result as OfflineScorecardRecord | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return result;
}
