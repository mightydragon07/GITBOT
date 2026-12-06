import { emptyDatabase, findResult, uid } from './grading';
import { ACTIVITY_LIMIT } from './migrate';
import * as cloud from './storage/cloud';
import { loadLocal, onExternalChange, saveLocal, type LoadSource } from './storage/local';
import type { ActivityKind, Database, Result, SaveStatus, Settings, Student } from './types';

type Activity = { kind: ActivityKind; message: string };

export type ChangeKind = 'load' | 'students' | 'settings' | 'replace' | 'external' | 'sync';
type Listener = (db: Database, kind: ChangeKind) => void;
type StatusListener = (status: SaveStatus, cloudUser: cloud.CloudUser | null) => void;

const PUSH_DELAY_MS = 800;

class Store {
  db: Database = emptyDatabase();
  loadSource: LoadSource = 'new';
  status: SaveStatus = { kind: 'idle' };
  cloudUser: cloud.CloudUser | null = null;
  /** True while the first cloud download after page load is in progress. */
  initialSync = false;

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
      if (this.cloudUser) {
        this.initialSync = true;
        this.emit('sync');
        await this.reconcile();
        this.initialSync = false;
        this.emit('sync');
      }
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

  private commit(next: Database, kind: ChangeKind, activity?: Activity): void {
    const at = new Date().toISOString();
    const log = activity
      ? [{ id: uid(), at, kind: activity.kind, message: activity.message, ...(this.cloudUser ? { by: this.cloudUser.email } : {}) }, ...next.activity].slice(0, ACTIVITY_LIMIT)
      : next.activity;
    this.db = { ...next, activity: log, updatedAt: at };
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

  /**
   * Creates or updates a student. `terms` maps term id → that term's results; each listed
   * term's results are replaced, and results in other terms are kept.
   */
  saveStudent(input: { id?: string; code: string; name: string; group: string; terms: Record<string, { subjectId: string; score: number }[]> }): Student {
    const now = new Date().toISOString();
    const existing = input.id ? this.db.students.find((s) => s.id === input.id) : undefined;
    const touched = new Set(Object.keys(input.terms));
    const kept = existing?.results.filter((r) => !touched.has(r.termId)) ?? [];
    const updated: Result[] = Object.entries(input.terms).flatMap(([termId, rows]) =>
      rows.map((r) => {
        const prev = existing && findResult(existing, r.subjectId, termId);
        return { subjectId: r.subjectId, termId, score: r.score, updatedAt: prev && prev.score === r.score ? prev.updatedAt : now };
      }),
    );
    const fields = { code: input.code.trim(), name: input.name.trim(), group: input.group.trim(), results: [...kept, ...updated], updatedAt: now };
    const student: Student = existing ? { ...existing, ...fields } : { id: uid(), ...fields, createdAt: now };
    const students = existing ? this.db.students.map((s) => (s.id === student.id ? student : s)) : [...this.db.students, student];
    this.commit({ ...this.db, students }, 'students', existing ? { kind: 'edit', message: `Edited ${student.name} (${student.code})` } : { kind: 'add', message: `Added ${student.name} (${student.code})` });
    return student;
  }

  /** Sets (or clears, with `null`) one result. Used by inline editing in the table. */
  setScore(studentId: string, subjectId: string, termId: string, score: number | null): void {
    const student = this.db.students.find((s) => s.id === studentId);
    if (!student) return;
    const prev = findResult(student, subjectId, termId);
    if ((prev?.score ?? null) === score) return;
    const now = new Date().toISOString();
    const others = student.results.filter((r) => !(r.subjectId === subjectId && r.termId === termId));
    const results = score === null ? others : [...others, { subjectId, termId, score, updatedAt: now }];
    const subject = this.db.settings.subjects.find((s) => s.id === subjectId)?.name ?? 'subject';
    const term = this.db.settings.terms.find((t) => t.id === termId)?.name ?? '';
    const change = score === null ? 'cleared' : prev ? `${prev.score} → ${score}` : `set to ${score}`;
    this.commit(
      { ...this.db, students: this.db.students.map((s) => (s.id === studentId ? { ...s, results, updatedAt: now } : s)) },
      'students',
      { kind: 'score', message: `${student.name}: ${subject} (${term}) ${change}` },
    );
  }

  /** Deletes and returns an undo function that restores the students at their original positions. */
  deleteStudents(ids: Set<string>): () => void {
    const removed = this.db.students.map((s, i) => ({ s, i })).filter(({ s }) => ids.has(s.id));
    const label = removed.length === 1 ? `${removed[0]!.s.name} (${removed[0]!.s.code})` : `${removed.length} students`;
    this.commit({ ...this.db, students: this.db.students.filter((s) => !ids.has(s.id)) }, 'students', { kind: 'delete', message: `Deleted ${label}` });
    return () => {
      const students = [...this.db.students];
      for (const { s, i } of removed) {
        if (students.some((x) => x.id === s.id || x.code === s.code)) continue;
        students.splice(Math.min(i, students.length), 0, s);
      }
      this.commit({ ...this.db, students }, 'students', { kind: 'restore', message: `Restored ${label}` });
    };
  }

  updateSettings(settings: Settings, activity: Activity | null = { kind: 'settings', message: 'Changed settings' }): void {
    const subjectIds = new Set(settings.subjects.map((s) => s.id));
    const termIds = new Set(settings.terms.map((t) => t.id));
    const keep = (r: Result) => subjectIds.has(r.subjectId) && termIds.has(r.termId);
    const students = this.db.students.map((s) => (s.results.every(keep) ? s : { ...s, results: s.results.filter(keep) }));
    this.commit({ ...this.db, settings, students }, 'settings', activity ?? undefined);
  }

  replace(db: Database, activity?: Activity): void {
    this.commit(db, 'replace', activity);
  }
}

export const store = new Store();
