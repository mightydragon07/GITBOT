export interface Subject {
  id: string;
  name: string;
}

export interface Result {
  subjectId: string;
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
  theme: ThemePreference;
}

export interface Database {
  version: 3;
  students: Student[];
  settings: Settings;
  updatedAt: string;
}

export type SaveStatus =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: Date }
  | { kind: 'error'; message: string };
