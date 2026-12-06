import { emptyDatabase, uid } from './grading';
import * as cloud from './storage/cloud';
import { loadLocal, onExternalChange, saveLocal, type LoadSource } from './storage/local';
import type { Database, Result, SaveStatus, Settings, Student } from './types';

export type ChangeKind = 'load' | 'students' | 'settings' | 'replace' | 'external';
type Listener = (db: Database, kind: ChangeKind) => void;
type StatusListener = (status: SaveStatus, cloudUser: cloud.CloudUser | null) => void;

const PUSH_DELAY_MS = 800;

class Store {
  db: Database = emptyDatabase();
  loadSource: LoadSource = 'new';
  status: SaveStatus = { kind: 'idle' };
  cloudUser: cloud.CloudUser | null = null;

  private listeners = new Set<Listener>();
  private statusListeners = new Set<StatusListener>();
  private pushTimer: number | undefined;
  private pending = false;

  init(): void {
    const { db, source } = loadLocal();
    this.loadSource = source;
    if (db) this.db = db;
    if (source === 'migrated') saveLocal(this.db);
    onExternalChange((next) => {
      this.db = next;
      this.emit('external');
    });
    window.addEventListener('online', () => this.pending && this.schedulePush(0));
    window.addEventListener('offline', () => this.pending && this.setStatus({ kind: 'error', message: 'Offline — changes are saved on this device and will sync when you reconnect.' }));
    void this.initCloud();
  }

  private async initCloud(): Promise<void> {
    if (!cloud.cloudConfigured) return;
    try {
      await cloud.onAuthChange((user) => {
        const changed = user?.id !== this.cloudUser?.id;
        this.cloudUser = user;
        this.setStatus(this.status);
        if (changed && user) void this.reconcile();
      });
      this.cloudUser = await cloud.currentUser();
      this.setStatus(this.status);
      if (this.cloudUser) await this.reconcile();
    } catch (err) {
      this.setStatus({ kind: 'error', message: `Cloud sync unavailable: ${(err as Error).message}` });
    }
  }

  /** On sign-in: keep whichever copy is newer, then make both sides match. */
  private async reconcile(): Promise<void> {
    this.setStatus({ kind: 'saving' });
    try {
      const remote = await cloud.pull();
      if (remote && Date.parse(remote.updatedAt) > Date.parse(this.db.updatedAt)) {
        this.db = remote;
        saveLocal(remote);
        this.emit('replace');
        this.setStatus({ kind: 'saved', at: new Date() });
      } else {
        await this.pushNow();
      }
    } catch (err) {
      this.setStatus({ kind: 'error', message: `Sync failed: ${(err as Error).message}` });
    }
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onStatus(fn: StatusListener): () => void {
    this.statusListeners.add(fn);
    fn(this.status, this.cloudUser);
    return () => this.statusListeners.delete(fn);
  }

  private emit(kind: ChangeKind): void {
    for (const fn of this.listeners) fn(this.db, kind);
  }

  private setStatus(status: SaveStatus): void {
    this.status = status;
    for (const fn of this.statusListeners) fn(status, this.cloudUser);
  }

  private commit(next: Database, kind: ChangeKind): void {
    this.db = { ...next, updatedAt: new Date().toISOString() };
    this.emit(kind);
    try {
      saveLocal(this.db);
    } catch (err) {
      this.setStatus({ kind: 'error', message: `Could not save on this device: ${(err as Error).message}` });
      return;
    }
    if (this.cloudUser) {
      this.pending = true;
      this.setStatus({ kind: 'saving' });
      this.schedulePush(PUSH_DELAY_MS);
    } else {
      this.setStatus({ kind: 'saved', at: new Date() });
    }
  }

  private schedulePush(delay: number): void {
    window.clearTimeout(this.pushTimer);
    this.pushTimer = window.setTimeout(() => void this.pushNow(), delay);
  }

  private async pushNow(): Promise<void> {
    if (!this.cloudUser) return;
    if (!navigator.onLine) {
      this.setStatus({ kind: 'error', message: 'Offline — changes are saved on this device and will sync when you reconnect.' });
      return;
    }
    this.setStatus({ kind: 'saving' });
    try {
      await cloud.push(this.db);
      this.pending = false;
      this.setStatus({ kind: 'saved', at: new Date() });
    } catch (err) {
      this.setStatus({ kind: 'error', message: `Sync failed: ${(err as Error).message}` });
    }
  }

  retrySync(): void {
    void this.pushNow();
  }

  // ---------- Actions ----------

  findByCode(code: string): Student | undefined {
    const key = code.trim().toLowerCase();
    return this.db.students.find((s) => s.code.toLowerCase() === key);
  }

  saveStudent(input: { id?: string; code: string; name: string; results: { subjectId: string; score: number }[] }): Student {
    const now = new Date().toISOString();
    const existing = input.id ? this.db.students.find((s) => s.id === input.id) : undefined;
    const results: Result[] = input.results.map((r) => {
      const prev = existing?.results.find((x) => x.subjectId === r.subjectId);
      return { subjectId: r.subjectId, score: r.score, updatedAt: prev && prev.score === r.score ? prev.updatedAt : now };
    });
    const student: Student = existing
      ? { ...existing, code: input.code.trim(), name: input.name.trim(), results, updatedAt: now }
      : { id: uid(), code: input.code.trim(), name: input.name.trim(), results, createdAt: now, updatedAt: now };
    const students = existing ? this.db.students.map((s) => (s.id === student.id ? student : s)) : [...this.db.students, student];
    this.commit({ ...this.db, students }, 'students');
    return student;
  }

  /** Deletes and returns an undo function that restores the students at their original positions. */
  deleteStudents(ids: Set<string>): () => void {
    const removed = this.db.students.map((s, i) => ({ s, i })).filter(({ s }) => ids.has(s.id));
    this.commit({ ...this.db, students: this.db.students.filter((s) => !ids.has(s.id)) }, 'students');
    return () => {
      const students = [...this.db.students];
      for (const { s, i } of removed) {
        if (students.some((x) => x.id === s.id || x.code === s.code)) continue;
        students.splice(Math.min(i, students.length), 0, s);
      }
      this.commit({ ...this.db, students }, 'students');
    };
  }

  updateSettings(settings: Settings): void {
    const subjectIds = new Set(settings.subjects.map((s) => s.id));
    const students = this.db.students.map((s) =>
      s.results.every((r) => subjectIds.has(r.subjectId)) ? s : { ...s, results: s.results.filter((r) => subjectIds.has(r.subjectId)) },
    );
    this.commit({ ...this.db, settings, students }, 'settings');
  }

  replace(db: Database): void {
    this.commit(db, 'replace');
  }
}

export const store = new Store();
