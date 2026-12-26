// IndexedDB tabanlı proje kaydı
import type { Topology } from './sim/types';

export interface ProjectRecord { id: string; name: string; updated: number; topo: Topology; devices: number }

const DB = 'netlab';
const VER = 1;

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

export const persist = {
  async list(): Promise<ProjectRecord[]> {
    const all = await tx<ProjectRecord[]>('projects', 'readonly', (s) => s.getAll() as IDBRequest<ProjectRecord[]>);
    return all.sort((a, b) => b.updated - a.updated);
  },
  async save(rec: ProjectRecord) {
    await tx('projects', 'readwrite', (s) => s.put(rec));
  },
  async remove(id: string) {
    await tx('projects', 'readwrite', (s) => s.delete(id));
  },
  async get(id: string): Promise<ProjectRecord | undefined> {
    return tx<ProjectRecord | undefined>('projects', 'readonly', (s) => s.get(id) as IDBRequest<ProjectRecord | undefined>);
  },
  async saveAuto(topo: Topology, projectId: string | null) {
    await tx('meta', 'readwrite', (s) => s.put({ topo, projectId, time: Date.now() }, 'autosave'));
  },
  async loadAuto(): Promise<{ topo: Topology; projectId: string | null; time: number } | undefined> {
    return tx('meta', 'readonly', (s) => s.get('autosave'));
  },
};

export function isTopology(x: unknown): x is Topology {
  const t = x as Topology;
  return !!t && t.version === 1 && Array.isArray(t.devices) && Array.isArray(t.links);
}
