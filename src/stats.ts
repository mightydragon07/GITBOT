import { BORDERLINE_MARGIN, inScope, letterFor, resultsInTerm, round1, scopeScore, subjectName } from './grading';
import type { Database, Scope, Student } from './types';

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

export interface TermPoint {
  termId: string;
  name: string;
  mean: number | null;
  passRate: number | null;
  graded: number;
}

export type RiskReason = 'below' | 'borderline' | 'falling';

export interface RiskEntry {
  student: Student;
  score: number;
  reasons: RiskReason[];
  /** Change from the previous term's score, when there is one. */
  change: number | null;
  weakest: { subject: string; score: number } | null;
}

/** Drop (in points) from the previous term that flags a student as falling. */
export const FALLING_DROP = 10;

export const ALL_SCOPE: Scope = { termId: 'all', subjectId: null, group: null };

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

/** One score per student in scope (students with no results in scope are left out). */
export function scopedScores(db: Database, scope: Scope): { student: Student; score: number }[] {
  const out: { student: Student; score: number }[] = [];
  for (const student of db.students) {
    if (!inScope(student, scope)) continue;
    const score = scopeScore(student, scope, db.settings.subjects);
    if (score !== null) out.push({ student, score });
  }
  return out;
}

export function summarize(db: Database, scope: Scope = ALL_SCOPE): Summary {
  const scored = scopedScores(db, scope);
  const values = scored.map((s) => s.score);
  let top: Summary['top'] = null;
  for (const { student, score } of scored) {
    if (!top || score > top.score || (score === top.score && student.name.localeCompare(top.name) < 0)) {
      top = { name: student.name, score };
    }
  }
  const passing = values.filter((v) => v >= db.settings.passMark).length;
  return {
    students: db.students.filter((s) => inScope(s, scope)).length,
    graded: values.length,
    mean: r1(mean(values)),
    median: r1(median(values)),
    stdDev: r1(stdDev(values)),
    passRate: values.length ? r1((passing / values.length) * 100) : null,
    top,
  };
}

export function distribution(db: Database, scope: Scope = ALL_SCOPE): BandCount[] {
  const values = scopedScores(db, scope).map((s) => s.score);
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

/** Per-subject averages for the scope's term and group (the subject part of the scope is ignored). */
export function subjectStats(db: Database, scope: Scope = ALL_SCOPE): SubjectStat[] {
  const students = db.students.filter((s) => inScope(s, scope));
  return db.settings.subjects.map((subject) => {
    const scores = students.flatMap((s) => resultsInTerm(s, scope.termId).filter((r) => r.subjectId === subject.id).map((r) => r.score));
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

/** Class average and pass rate for each term, in term order (the scope's term is ignored). */
export function termTrend(db: Database, scope: Scope = ALL_SCOPE): TermPoint[] {
  return db.settings.terms.map((t) => {
    const s = summarize(db, { ...scope, termId: t.id });
    return { termId: t.id, name: t.name, mean: s.mean, passRate: s.passRate, graded: s.graded };
  });
}

export function studentTrend(db: Database, student: Student, subjectId: string | null = null): { termId: string; name: string; score: number | null }[] {
  return db.settings.terms.map((t) => ({ termId: t.id, name: t.name, score: scopeScore(student, { termId: t.id, subjectId }, db.settings.subjects) }));
}

/** Rank (1-based, ties share a rank) among graded students in the same scope. */
export function rankOf(db: Database, studentId: string, scope: Scope = ALL_SCOPE): { rank: number; of: number } | null {
  const scored = scopedScores(db, scope);
  const me = scored.find((x) => x.student.id === studentId);
  if (!me) return null;
  return { rank: scored.filter((x) => x.score > me.score).length + 1, of: scored.length };
}

/**
 * Students who need attention in this scope: below the pass mark, just above it,
 * or dropped sharply since the previous term. Worst first.
 */
export function atRisk(db: Database, scope: Scope): RiskEntry[] {
  const { passMark, terms, subjects } = db.settings;
  const termIdx = scope.termId === 'all' ? -1 : terms.findIndex((t) => t.id === scope.termId);
  const prevTerm = termIdx > 0 ? terms[termIdx - 1]!.id : null;
  const out: RiskEntry[] = [];

  for (const { student, score } of scopedScores(db, scope)) {
    const reasons: RiskReason[] = [];
    if (score < passMark) reasons.push('below');
    else if (score < passMark + BORDERLINE_MARGIN) reasons.push('borderline');

    let change: number | null = null;
    if (prevTerm) {
      const prev = scopeScore(student, { termId: prevTerm, subjectId: scope.subjectId }, subjects);
      if (prev !== null) {
        change = round1(score - prev);
        if (change <= -FALLING_DROP) reasons.push('falling');
      }
    }
    if (reasons.length === 0) continue;

    let weakest: RiskEntry['weakest'] = null;
    if (scope.subjectId === null) {
      for (const r of resultsInTerm(student, scope.termId)) {
        if (!weakest || r.score < weakest.score) weakest = { subject: subjectName(subjects, r.subjectId), score: r.score };
      }
    }
    out.push({ student, score, reasons, change, weakest });
  }

  const severity = (e: RiskEntry) => (e.reasons.includes('below') ? 0 : e.reasons.includes('falling') ? 1 : 2);
  return out.sort((a, b) => severity(a) - severity(b) || a.score - b.score);
}
