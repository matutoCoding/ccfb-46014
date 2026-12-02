/**
 * IndexedDB 持久层：项目、建筑、窗户、分析结果分表存储。
 * 全部 Promise 化，库名/版本集中管理，支持结构化克隆（含 Date/嵌套对象）。
 */
import type { AnalysisResult, Building, Project, WindowSpec } from '../model/types';

const DB_NAME = 'sunlight-analysis-db';
const DB_VERSION = 1;

const STORES = {
  projects: 'projects',
  buildings: 'buildings',
  windows: 'windows',
  results: 'results',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.projects)) {
        db.createObjectStore(STORES.projects, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.buildings)) {
        const s = db.createObjectStore(STORES.buildings, { keyPath: 'id' });
        s.createIndex('projectId', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.windows)) {
        const s = db.createObjectStore(STORES.windows, { keyPath: 'id' });
        s.createIndex('projectId', 'projectId', { unique: false });
        s.createIndex('buildingId', 'buildingId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.results)) {
        const s = db.createObjectStore(STORES.results, { keyPath: 'id' });
        s.createIndex('projectId', 'projectId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(
  store: string,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T> | IDBRequest<IDBValidKey>,
): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store)) as IDBRequest<T>;
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export const storage = {
  // ---- 项目 ----
  async putProject(p: Project): Promise<void> {
    await tx(STORES.projects, 'readwrite', (s) => s.put(p));
  },
  async getProject(id: string): Promise<Project | undefined> {
    return tx<Project | undefined>(STORES.projects, 'readonly', (s) => s.get(id));
  },
  async listProjects(): Promise<Project[]> {
    return tx<Project[]>(STORES.projects, 'readonly', (s) => s.getAll());
  },
  async deleteProject(id: string): Promise<void> {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(Object.values(STORES), 'readwrite');
      t.objectStore(STORES.projects).delete(id);
      const bStore = t.objectStore(STORES.buildings);
      const wStore = t.objectStore(STORES.windows);
      const rStore = t.objectStore(STORES.results);
      bStore.index('projectId').openCursor(id).onsuccess = (e) => {
        const cur = (e.target as IDBRequest<IDBCursorWithValue>).result;
        if (cur) {
          cur.delete();
          cur.continue();
        }
      };
      wStore.index('projectId').openCursor(id).onsuccess = (e) => {
        const cur = (e.target as IDBRequest<IDBCursorWithValue>).result;
        if (cur) {
          cur.delete();
          cur.continue();
        }
      };
      rStore.index('projectId').openCursor(id).onsuccess = (e) => {
        const cur = (e.target as IDBRequest<IDBCursorWithValue>).result;
        if (cur) {
          cur.delete();
          cur.continue();
        }
      };
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },

  // ---- 建筑 ----
  async putBuilding(b: Building): Promise<void> {
    await tx(STORES.buildings, 'readwrite', (s) => s.put(b));
  },
  async putBuildings(bs: Building[]): Promise<void> {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(STORES.buildings, 'readwrite');
      const s = t.objectStore(STORES.buildings);
      for (const b of bs) s.put(b);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },
  async listBuildings(projectId: string): Promise<Building[]> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORES.buildings, 'readonly');
      const req = t.objectStore(STORES.buildings).index('projectId').getAll(projectId);
      req.onsuccess = () => resolve(req.result as Building[]);
      req.onerror = () => reject(req.error);
    });
  },
  async deleteBuilding(id: string): Promise<void> {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction([STORES.buildings, STORES.windows], 'readwrite');
      t.objectStore(STORES.buildings).delete(id);
      t.objectStore(STORES.windows)
        .index('buildingId')
        .openCursor(id).onsuccess = (e) => {
          const cur = (e.target as IDBRequest<IDBCursorWithValue>).result;
          if (cur) {
            cur.delete();
            cur.continue();
          }
        };
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },

  // ---- 窗户 ----
  async putWindows(ws: WindowSpec[]): Promise<void> {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(STORES.windows, 'readwrite');
      const s = t.objectStore(STORES.windows);
      for (const w of ws) s.put(w);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },
  async listWindows(projectId: string): Promise<WindowSpec[]> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORES.windows, 'readonly');
      const req = t.objectStore(STORES.windows).index('projectId').getAll(projectId);
      req.onsuccess = () => resolve(req.result as WindowSpec[]);
      req.onerror = () => reject(req.error);
    });
  },

  // ---- 分析结果 ----
  async putResult(r: AnalysisResult): Promise<void> {
    await tx(STORES.results, 'readwrite', (s) => s.put(r));
  },
  async listResults(projectId: string): Promise<AnalysisResult[]> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORES.results, 'readonly');
      const req = t.objectStore(STORES.results).index('projectId').getAll(projectId);
      req.onsuccess = () => resolve(req.result as AnalysisResult[]);
      req.onerror = () => reject(req.error);
    });
  },
};

/** 仅供测试/重置：清空整个数据库 */
export async function clearAll(): Promise<void> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(Object.values(STORES), 'readwrite');
    for (const name of Object.values(STORES)) t.objectStore(name).clear();
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}
