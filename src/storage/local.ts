import { migrate } from '../migrate';
import type { Database } from '../types';

export const STORAGE_KEY = 'veritas:db:v3';
/** Keys written by the previous version of the app. Read once for migration, never modified. */
const LEGACY_KEYS = ['nexus_students', 'nexus_backup'] as const;

export type LoadSource = 'saved' | 'migrated' | 'new';

export function loadLocal(): { db: Database | null; source: LoadSource } {
  const current = localStorage.getItem(STORAGE_KEY);
  if (current) {
    try {
      return { db: migrate(JSON.parse(current)), source: 'saved' };
    } catch (err) {
      console.error('Saved data is unreadable; keeping a copy and starting fresh.', err);
      localStorage.setItem(`${STORAGE_KEY}:corrupt:${Date.now()}`, current);
    }
  }
  for (const key of LEGACY_KEYS) {
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    try {
      const db = migrate(JSON.parse(raw));
      if (db.students.length) return { db, source: 'migrated' };
    } catch {
      /* try the next legacy key */
    }
  }
  return { db: null, source: 'new' };
}

export function saveLocal(db: Database): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}

/** Fires when another tab saves, so every open tab shows the same data. */
export function onExternalChange(cb: (db: Database) => void): () => void {
  const handler = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY || !e.newValue) return;
    try {
      cb(migrate(JSON.parse(e.newValue)));
    } catch {
      /* ignore partial writes */
    }
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}
