export interface Subject {
  id: string;
  name: string;
  /** Relative weight in a student's overall average. Default 1. */
  weight: number;
}

/** An assessment period (term, semester, exam sitting). Ordered oldest → newest. */
export interface Term {
  id: string;
  name: string;
}

export interface Result {
  subjectId: string;
  termId: string;
  /** 0–100, up to one decimal place. */
  score: number;
  updatedAt: string;
}

export interface Student {
  /** Internal, stable id (UUID). Never shown. */
  id: string;
  /** The school's student number, shown to users and unique. */
  code: string;
  name: string;
  /** Class or group, e.g. "10A". Empty string when unassigned. */
  group: string;
  results: Result[];
  createdAt: string;
  updatedAt: string;
}

export interface GradeBand {
  letter: string;
  /** Inclusive lower bound (0–100). */
  min: number;
}

export type ThemePreference = 'system' | 'light' | 'dark';

export interface Settings {
  passMark: number;
  /** Sorted from highest `min` to lowest by `normalizeBands`. */
  bands: GradeBand[];
  subjects: Subject[];
  terms: Term[];
  theme: ThemePreference;
}

export type ActivityKind = 'add' | 'edit' | 'delete' | 'import' | 'restore' | 'settings' | 'score';

export interface ActivityEntry {
  id: string;
  at: string;
  kind: ActivityKind;
  message: string;
  /** Email of the signed-in user when cloud sync is on. */
  by?: string;
}

export interface Database {
  version: 4;
  students: Student[];
  settings: Settings;
  activity: ActivityEntry[];
  updatedAt: string;
}

export type SaveStatus =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: Date }
  | { kind: 'error'; message: string };

/** What the dashboard is looking at. `termId: 'all'` averages across every term. */
export interface Scope {
  termId: string | 'all';
  subjectId: string | null;
  group: string | null;
}
