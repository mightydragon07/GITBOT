import { letterFor, round1, studentAverage, studentScore } from './grading';
import type { Database, Student } from './types';

export interface Summary {
  students: number;
  graded: number;
  mean: number | null;
  median: number | null;
  stdDev: number | null;
  passRate: number | null;
  top: { name: string; score: number } | null;
}

export interface BandCount {
  letter: string;
  min: number;
  count: number;
  share: number;
}

export interface SubjectStat {
  id: string;
  name: string;
  count: number;
  mean: number | null;
  passRate: number | null;
}

export function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

/** Population standard deviation (the class is the whole population). */
export function stdDev(values: number[]): number | null {
  const m = mean(values);
  if (m === null) return null;
  const variance = values.reduce((acc, v) => acc + (v - m) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

const r1 = (n: number | null): number | null => (n === null ? null : round1(n));

/** Scores for the given scope: one per student (their average, or their score in `subjectId`). */
export function scopedScores(students: Student[], subjectId: string | null): { student: Student; score: number }[] {
  const out: { student: Student; score: number }[] = [];
  for (const student of students) {
    const score = studentScore(student, subjectId);
    if (score !== null) out.push({ student, score });
  }
  return out;
}

export function summarize(db: Database, subjectId: string | null = null): Summary {
  const scored = scopedScores(db.students, subjectId);
  const values = scored.map((s) => s.score);
  let top: Summary['top'] = null;
  for (const { student, score } of scored) {
    if (!top || score > top.score || (score === top.score && student.name.localeCompare(top.name) < 0)) {
      top = { name: student.name, score };
    }
  }
  const passing = values.filter((v) => v >= db.settings.passMark).length;
  return {
    students: db.students.length,
    graded: values.length,
    mean: r1(mean(values)),
    median: r1(median(values)),
    stdDev: r1(stdDev(values)),
    passRate: values.length ? r1((passing / values.length) * 100) : null,
    top,
  };
}

export function distribution(db: Database, subjectId: string | null = null): BandCount[] {
  const values = scopedScores(db.students, subjectId).map((s) => s.score);
  const counts = new Map<string, number>(db.settings.bands.map((b) => [b.letter, 0]));
  for (const v of values) {
    const letter = letterFor(v, db.settings.bands);
    counts.set(letter, (counts.get(letter) ?? 0) + 1);
  }
  return db.settings.bands.map((b) => {
    const count = counts.get(b.letter) ?? 0;
    return { letter: b.letter, min: b.min, count, share: values.length ? count / values.length : 0 };
  });
}

export function subjectStats(db: Database): SubjectStat[] {
  return db.settings.subjects.map((subject) => {
    const scores = db.students.flatMap((s) => s.results.filter((r) => r.subjectId === subject.id).map((r) => r.score));
    const passing = scores.filter((v) => v >= db.settings.passMark).length;
    return {
      id: subject.id,
      name: subject.name,
      count: scores.length,
      mean: r1(mean(scores)),
      passRate: scores.length ? r1((passing / scores.length) * 100) : null,
    };
  });
}

/** Rank (1-based, ties share a rank) of a student by average among all graded students. */
export function rankOf(db: Database, studentId: string): { rank: number; of: number } | null {
  const averages = db.students
    .map((s) => ({ id: s.id, avg: studentAverage(s) }))
    .filter((x): x is { id: string; avg: number } => x.avg !== null);
  const me = averages.find((x) => x.id === studentId);
  if (!me) return null;
  return { rank: averages.filter((x) => x.avg > me.avg).length + 1, of: averages.length };
}
