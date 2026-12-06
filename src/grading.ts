import type { Database, GradeBand, Settings, Student, Subject } from './types';

export const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const DEFAULT_SUBJECT_NAMES = [
  'Mathematics',
  'Science',
  'English',
  'History',
  'Computer Science',
  'Physics',
  'Chemistry',
  'Biology',
] as const;

export const DEFAULT_BANDS: GradeBand[] = [
  { letter: 'A+', min: 90 },
  { letter: 'A', min: 80 },
  { letter: 'B', min: 70 },
  { letter: 'C', min: 60 },
  { letter: 'D', min: 50 },
  { letter: 'F', min: 0 },
];

export function defaultSettings(): Settings {
  return {
    passMark: 60,
    bands: DEFAULT_BANDS.map((b) => ({ ...b })),
    subjects: DEFAULT_SUBJECT_NAMES.map((name) => ({ id: uid(), name })),
    theme: 'system',
  };
}

export function emptyDatabase(): Database {
  return { version: 3, students: [], settings: defaultSettings(), updatedAt: new Date().toISOString() };
}

/** Sorts bands high→low and guarantees a band starting at 0 so every score has a letter. */
export function normalizeBands(bands: GradeBand[]): GradeBand[] {
  const cleaned = bands
    .filter((b) => b.letter.trim() !== '' && Number.isFinite(b.min))
    .map((b) => ({ letter: b.letter.trim(), min: clamp(b.min, 0, 100) }))
    .sort((a, b) => b.min - a.min);
  const last = cleaned[cleaned.length - 1];
  if (!last || last.min > 0) cleaned.push({ letter: 'F', min: 0 });
  return cleaned;
}

export function letterFor(score: number, bands: GradeBand[]): string {
  for (const band of bands) if (score >= band.min) return band.letter;
  return bands[bands.length - 1]?.letter ?? '—';
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Rounds to one decimal place without floating-point noise. */
export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function studentAverage(student: Student): number | null {
  if (student.results.length === 0) return null;
  const sum = student.results.reduce((acc, r) => acc + r.score, 0);
  return round1(sum / student.results.length);
}

export function studentScore(student: Student, subjectId: string | null): number | null {
  if (subjectId === null) return studentAverage(student);
  return student.results.find((r) => r.subjectId === subjectId)?.score ?? null;
}

export type Standing = 'passing' | 'failing' | 'none';

export function standing(score: number | null, passMark: number): Standing {
  if (score === null) return 'none';
  return score >= passMark ? 'passing' : 'failing';
}

export function subjectName(subjects: Subject[], id: string): string {
  return subjects.find((s) => s.id === id)?.name ?? 'Unknown subject';
}

export function parseScore(raw: string): number | null {
  const trimmed = raw.trim().replace(/%$/, '');
  if (trimmed === '') return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return round1(n);
}
