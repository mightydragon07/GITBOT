import { describe, expect, it } from 'vitest';
import { applyImport, exportCsv, parseCsv, planImport } from '../src/csv';
import { emptyDatabase, letterFor, normalizeBands, parseScore, scopeScore, standing, weightedAverage } from '../src/grading';
import { InvalidDataError, migrate } from '../src/migrate';
import { withSampleData } from '../src/sample';
import { ALL_SCOPE, atRisk, distribution, median, rankOf, stdDev, subjectStats, summarize, termTrend } from '../src/stats';
import type { Database, Scope } from '../src/types';

const T = '2026-01-01T00:00:00.000Z';

function sampleDb(): Database {
  const db = emptyDatabase();
  const [math, sci] = db.settings.subjects;
  const t1 = db.settings.terms[0]!.id;
  const r = (subjectId: string, score: number, termId = t1) => ({ subjectId, termId, score, updatedAt: T });
  db.students = [
    { id: 'a', code: 'S1', name: 'Ada', group: '10A', createdAt: T, updatedAt: T, results: [r(math!.id, 95), r(sci!.id, 85)] },
    { id: 'b', code: 'S2', name: 'Ben', group: '10B', createdAt: T, updatedAt: T, results: [r(math!.id, 55)] },
    { id: 'c', code: 'S3', name: 'Cy', group: '10A', createdAt: T, updatedAt: T, results: [r(sci!.id, 72.5)] },
    { id: 'd', code: 'S4', name: 'Di', group: '', createdAt: T, updatedAt: T, results: [] },
  ];
  return db;
}

function withTwoTerms(): { db: Database; t1: string; t2: string } {
  const db = sampleDb();
  const t1 = db.settings.terms[0]!.id;
  const t2 = 't2';
  db.settings.terms.push({ id: t2, name: 'Term 2' });
  const math = db.settings.subjects[0]!.id;
  db.students[0]!.results.push({ subjectId: math, termId: t2, score: 70, updatedAt: T }); // Ada falls 90 → 70
  db.students[1]!.results.push({ subjectId: math, termId: t2, score: 62, updatedAt: T }); // Ben 55 → 62
  return { db, t1, t2 };
}

describe('grading', () => {
  it('maps scores to letters at band boundaries', () => {
    const bands = normalizeBands([{ letter: 'A', min: 80 }, { letter: 'B', min: 60 }]);
    expect(bands.at(-1)).toEqual({ letter: 'F', min: 0 });
    expect(letterFor(80, bands)).toBe('A');
    expect(letterFor(79.9, bands)).toBe('B');
    expect(letterFor(0, bands)).toBe('F');
  });

  it('parses scores strictly', () => {
    expect(parseScore('88')).toBe(88);
    expect(parseScore('72.46%')).toBe(72.5);
    expect(parseScore('101')).toBeNull();
    expect(parseScore('-1')).toBeNull();
    expect(parseScore('abc')).toBeNull();
    expect(parseScore('')).toBeNull();
  });

  it('derives standing from the pass mark', () => {
    expect(standing(60, 60)).toBe('passing');
    expect(standing(59.9, 60)).toBe('failing');
    expect(standing(null, 60)).toBe('none');
  });

  it('weights subjects and averages repeated subjects first', () => {
    const subjects = [{ id: 'm', name: 'M', weight: 3 }, { id: 'e', name: 'E', weight: 1 }, { id: 'x', name: 'X', weight: 0 }];
    const r = (subjectId: string, score: number, termId = 't') => ({ subjectId, termId, score, updatedAt: T });
    expect(weightedAverage([r('m', 80), r('e', 40)], subjects)).toBe(70);
    expect(weightedAverage([r('m', 60), r('m', 100, 't2'), r('e', 40)], subjects)).toBe(70);
    expect(weightedAverage([r('x', 10), r('e', 50)], subjects)).toBe(50);
    expect(weightedAverage([r('x', 10)], subjects)).toBeNull();
  });

  it('scores by term and subject', () => {
    const { db, t1, t2 } = withTwoTerms();
    const ada = db.students[0]!;
    const math = db.settings.subjects[0]!.id;
    expect(scopeScore(ada, { termId: t1, subjectId: null }, db.settings.subjects)).toBe(90);
    expect(scopeScore(ada, { termId: t2, subjectId: null }, db.settings.subjects)).toBe(70);
    expect(scopeScore(ada, { termId: 'all', subjectId: math }, db.settings.subjects)).toBe(82.5);
  });
});

describe('stats', () => {
  it('computes median and population std dev', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(stdDev([2, 4, 4, 4, 5, 5, 7, 9])).toBe(2);
  });

  it('summarizes student averages and ignores ungraded students', () => {
    const s = summarize(sampleDb());
    expect(s.students).toBe(4);
    expect(s.graded).toBe(3);
    expect(s.mean).toBe(72.5);
    expect(s.median).toBe(72.5);
    expect(s.passRate).toBe(66.7);
    expect(s.top).toEqual({ name: 'Ada', score: 90 });
  });

  it('scopes by subject, group and term', () => {
    const db = sampleDb();
    const math = db.settings.subjects[0]!.id;
    expect(summarize(db, { ...ALL_SCOPE, subjectId: math }).mean).toBe(75);
    const tenA: Scope = { ...ALL_SCOPE, group: '10A' };
    expect(summarize(db, tenA)).toMatchObject({ students: 2, graded: 2, mean: 81.3 });
    expect(distribution(db).reduce((a, d) => a + d.count, 0)).toBe(3);
    expect(subjectStats(db)[0]).toMatchObject({ count: 2, mean: 75, passRate: 50 });
    expect(subjectStats(db, tenA)[0]).toMatchObject({ count: 1, mean: 95 });
    expect(rankOf(db, 'c')).toEqual({ rank: 2, of: 3 });
    expect(rankOf(db, 'd')).toBeNull();
  });

  it('builds a term trend', () => {
    const { db } = withTwoTerms();
    const trend = termTrend(db);
    expect(trend.map((p) => p.mean)).toEqual([72.5, 66]);
    expect(trend[1]).toMatchObject({ graded: 2, passRate: 100 });
  });

  it('flags below-pass, borderline and falling students, worst first', () => {
    const { db, t2 } = withTwoTerms();
    const risk = atRisk(db, { termId: t2, subjectId: null, group: null });
    expect(risk.map((r) => [r.student.code, r.reasons])).toEqual([
      ['S1', ['falling']],
      ['S2', ['borderline']],
    ]);
    expect(risk[0]!.change).toBe(-20);
    expect(risk[0]!.weakest).toEqual({ subject: 'Mathematics', score: 70 });
    expect(atRisk(sampleDb(), ALL_SCOPE).map((r) => r.student.code)).toEqual(['S2']);
  });

  it('sample data spans three terms and two classes', () => {
    const db = withSampleData(emptyDatabase());
    expect(db.settings.terms.map((t) => t.name)).toEqual(['Term 1', 'Term 2', 'Term 3']);
    expect(db.students).toHaveLength(24);
    expect(new Set(db.students.map((s) => s.group))).toEqual(new Set(['10A', '10B']));
    expect(withSampleData(db).students).toHaveLength(24); // idempotent
  });
});

describe('csv', () => {
  const plan = (db: Database, text: string) => planImport(text, db.settings.subjects, db.settings.terms, db.settings.terms.at(-1)!.name);

  it('parses quotes, escaped quotes, CRLF and BOM', () => {
    expect(parseCsv('﻿a,"b,c","say ""hi"""\r\n1,2,3\n\n')).toEqual([
      ['a', 'b,c', 'say "hi"'],
      ['1', '2', '3'],
    ]);
  });

  it('round-trips export → import including terms and classes', () => {
    const { db } = withTwoTerms();
    db.students[1]!.name = 'Ben, "the" Brave';
    const p = plan(db, exportCsv(db));
    expect(p.errors).toEqual([]);
    const fresh = emptyDatabase();
    fresh.settings = structuredClone(db.settings);
    const next = applyImport(fresh, p, 'replace');
    expect(next.students.map((s) => [s.name, s.group, s.results.length])).toEqual(db.students.map((s) => [s.name, s.group, s.results.length]));
    expect(summarize(next)).toEqual(summarize(db));
  });

  it('neutralises formula cells on export', () => {
    const db = sampleDb();
    db.students[0]!.name = '=HYPERLINK("x")';
    expect(exportCsv(db)).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('reports row errors, accepts header aliases and creates subjects and terms', () => {
    const db = emptyDatabase();
    const p = plan(db, 'ID,Full Name,Course,Grade,Exam\nS1,Ada,Mathematics,90,Midterm\nS2,B,Art,50,\nS3,Cy,Art,150,\n,No Id,Art,1,\nS4,Dee,Art,77,');
    expect(p.errors.map((e) => e.line)).toEqual([3, 4, 5]);
    expect(p.newSubjects).toEqual(['Art']);
    expect(p.newTerms).toEqual(['Midterm']);
    const next = applyImport(db, p, 'merge');
    expect(next.settings.terms.map((t) => t.name)).toEqual(['Term 1', 'Midterm']);
    const dee = next.students.find((s) => s.code === 'S4')!;
    expect(dee.results[0]!.termId).toBe(next.settings.terms[0]!.id); // blank term → default term
  });

  it('merge updates existing students by ID without mutating the original', () => {
    const db = sampleDb();
    const p = plan(db, 'student_id,name,class,subject,score\nS2,Ben,10C,Mathematics,65\nS9,New,,Science,70');
    const next = applyImport(db, p, 'merge');
    expect(next.students).toHaveLength(5);
    const ben = next.students.find((s) => s.code === 'S2')!;
    expect([ben.results[0]!.score, ben.group]).toEqual([65, '10C']);
    expect(db.students[1]!.results[0]!.score).toBe(55);
  });
});

describe('migrate', () => {
  const legacy = [
    { name: 'Ada', id: 'S1', grade: 91, course: 'Mathematics', status: 'Passing', dateAdded: '2025-09-01T00:00:00.000Z' },
    { name: 'Ada', id: 'S1', grade: 80, course: 'Pottery', status: 'Passing' },
    { name: 'Ben', id: 'S2', grade: 40, course: 'Science', status: 'Failing' },
  ];

  it('upgrades the v2 localStorage array, merging duplicate IDs and adding unknown courses', () => {
    const db = migrate(legacy);
    expect(db.version).toBe(4);
    expect(db.students).toHaveLength(2);
    expect(db.students[0]!.results).toHaveLength(2);
    expect(db.students[0]!.results[0]!.termId).toBe(db.settings.terms[0]!.id);
    expect(db.settings.subjects.some((s) => s.name === 'Pottery' && s.weight === 1)).toBe(true);
    expect(db.students[0]!.createdAt).toBe('2025-09-01T00:00:00.000Z');
  });

  it('accepts v2 backups and exports', () => {
    expect(migrate({ data: legacy, version: '2.0' }).students).toHaveLength(2);
    expect(migrate({ students: legacy, version: '2.0' }).students).toHaveLength(2);
  });

  it('upgrades v3 documents: adds a term, weights and empty groups', () => {
    const v3 = {
      version: 3,
      updatedAt: T,
      settings: { passMark: 50, bands: [{ letter: 'P', min: 50 }], subjects: [{ id: 'm', name: 'Maths' }], theme: 'dark' },
      students: [{ id: 'a', code: 'S1', name: 'Ada', createdAt: T, updatedAt: T, results: [{ subjectId: 'm', score: 70, updatedAt: T }] }],
    };
    const db = migrate(v3);
    expect(db.version).toBe(4);
    expect(db.settings.terms).toHaveLength(1);
    expect(db.settings.subjects[0]).toMatchObject({ name: 'Maths', weight: 1 });
    expect(db.students[0]).toMatchObject({ group: '' });
    expect(db.students[0]!.results[0]!.termId).toBe(db.settings.terms[0]!.id);
    expect(db.settings.theme).toBe('dark');
    expect(db.activity).toEqual([]);
  });

  it('validates v4 documents, dropping bad rows and activity', () => {
    const db = sampleDb();
    const raw = JSON.parse(JSON.stringify(db));
    raw.students.push({ code: 'S1', name: 'Dup' }, { code: '', name: 'x' });
    raw.students[0].results.push({ subjectId: 'nope', termId: 'x', score: 50 });
    raw.activity = [{ kind: 'add', message: 'ok', at: T }, { kind: 'hack', message: 'no' }];
    const out = migrate(raw);
    expect(out.students).toHaveLength(4);
    expect(out.students[0]!.results).toHaveLength(2);
    expect(out.activity.map((a) => a.message)).toEqual(['ok']);
  });

  it('rejects unrelated files', () => {
    expect(() => migrate({ hello: 'world' })).toThrow(InvalidDataError);
  });
});
