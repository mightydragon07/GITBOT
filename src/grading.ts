import type { Database, GradeBand, Result, Scope, Settings, Student, Subject } from './types';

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

/** Students within this many points above the pass mark are flagged as borderline. */
export const BORDERLINE_MARGIN = 5;

export function defaultSettings(): Settings {
  return {
    passMark: 60,
    bands: DEFAULT_BANDS.map((b) => ({ ...b })),
    subjects: DEFAULT_SUBJECT_NAMES.map((name) => ({ id: uid(), name, weight: 1 })),
    terms: [{ id: uid(), name: 'Term 1' }],
    theme: 'system',
  };
}

export function emptyDatabase(): Database {
  return { version: 4, students: [], settings: defaultSettings(), activity: [], updatedAt: new Date().toISOString() };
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

export function latestTermId(settings: Settings): string {
  return settings.terms[settings.terms.length - 1]!.id;
}

export function resultsInTerm(student: Student, termId: string | 'all'): Result[] {
  return termId === 'all' ? student.results : student.results.filter((r) => r.termId === termId);
}

/**
 * Weighted mean of results, weighting each subject by its `weight`. When a subject has
 * several results (across terms), they are averaged first so every subject counts once.
 */
export function weightedAverage(results: Result[], subjects: Subject[]): number | null {
  if (results.length === 0) return null;
  const bySubject = new Map<string, number[]>();
  for (const r of results) {
    const list = bySubject.get(r.subjectId);
    if (list) list.push(r.score);
    else bySubject.set(r.subjectId, [r.score]);
  }
  const weights = new Map(subjects.map((s) => [s.id, s.weight]));
  let sum = 0;
  let total = 0;
  for (const [subjectId, scores] of bySubject) {
    const w = weights.get(subjectId) ?? 1;
    if (w <= 0) continue;
    sum += (scores.reduce((a, b) => a + b, 0) / scores.length) * w;
    total += w;
  }
  return total === 0 ? null : round1(sum / total);
}

/** The single number the dashboard shows for a student in a scope. */
export function scopeScore(student: Student, scope: Pick<Scope, 'termId' | 'subjectId'>, subjects: Subject[]): number | null {
  const results = resultsInTerm(student, scope.termId);
  if (scope.subjectId === null) return weightedAverage(results, subjects);
  const scores = results.filter((r) => r.subjectId === scope.subjectId).map((r) => r.score);
  if (scores.length === 0) return null;
  return round1(scores.reduce((a, b) => a + b, 0) / scores.length);
}

export function findResult(student: Student, subjectId: string, termId: string): Result | undefined {
  return student.results.find((r) => r.subjectId === subjectId && r.termId === termId);
}

export type Standing = 'passing' | 'failing' | 'none';

export function standing(score: number | null, passMark: number): Standing {
  if (score === null) return 'none';
  return score >= passMark ? 'passing' : 'failing';
}

export function subjectName(subjects: Subject[], id: string): string {
  return subjects.find((s) => s.id === id)?.name ?? 'Unknown subject';
}

export function termName(settings: Settings, id: string | 'all'): string {
  return id === 'all' ? 'All terms' : (settings.terms.find((t) => t.id === id)?.name ?? 'Unknown term');
}

export function parseScore(raw: string): number | null {
  const trimmed = raw.trim().replace(/%$/, '');
  if (trimmed === '') return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return round1(n);
}

export function groupsOf(db: Database): string[] {
  return [...new Set(db.students.map((s) => s.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

export function inScope(student: Student, scope: Pick<Scope, 'group'>): boolean {
  return scope.group === null || student.group === scope.group;
}
