import { describe, expect, it } from 'vitest';
import { applyImport, exportCsv, parseCsv, planImport } from '../src/csv';
import { emptyDatabase, letterFor, normalizeBands, parseScore, standing, studentAverage } from '../src/grading';
import { InvalidDataError, migrate } from '../src/migrate';
import { distribution, median, rankOf, stdDev, subjectStats, summarize } from '../src/stats';
import type { Database } from '../src/types';

function sampleDb(): Database {
  const db = emptyDatabase();
  const [math, sci] = db.settings.subjects;
  const t = '2026-01-01T00:00:00.000Z';
  db.students = [
    { id: 'a', code: 'S1', name: 'Ada', createdAt: t, updatedAt: t, results: [{ subjectId: math!.id, score: 95, updatedAt: t }, { subjectId: sci!.id, score: 85, updatedAt: t }] },
    { id: 'b', code: 'S2', name: 'Ben', createdAt: t, updatedAt: t, results: [{ subjectId: math!.id, score: 55, updatedAt: t }] },
    { id: 'c', code: 'S3', name: 'Cy', createdAt: t, updatedAt: t, results: [{ subjectId: sci!.id, score: 72.5, updatedAt: t }] },
    { id: 'd', code: 'S4', name: 'Di', createdAt: t, updatedAt: t, results: [] },
  ];
  return db;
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
});

describe('stats', () => {
  it('computes median and population std dev', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(stdDev([2, 4, 4, 4, 5, 5, 7, 9])).toBe(2);
  });

  it('summarizes student averages and ignores ungraded students', () => {
    const db = sampleDb();
    expect(studentAverage(db.students[0]!)).toBe(90);
    const s = summarize(db);
    expect(s.students).toBe(4);
    expect(s.graded).toBe(3);
    expect(s.mean).toBe(72.5);
    expect(s.median).toBe(72.5);
    expect(s.passRate).toBe(66.7);
    expect(s.top).toEqual({ name: 'Ada', score: 90 });
  });

  it('scopes summary, distribution and subjects', () => {
    const db = sampleDb();
    const math = db.settings.subjects[0]!.id;
    expect(summarize(db, math).mean).toBe(75);
    const dist = distribution(db);
    expect(dist.find((d) => d.letter === 'A+')?.count).toBe(1);
    expect(dist.reduce((a, d) => a + d.count, 0)).toBe(3);
    expect(subjectStats(db)[0]).toMatchObject({ count: 2, mean: 75, passRate: 50 });
    expect(rankOf(db, 'c')).toEqual({ rank: 2, of: 3 });
    expect(rankOf(db, 'd')).toBeNull();
  });
});

describe('csv', () => {
  it('parses quotes, escaped quotes, CRLF and BOM', () => {
    expect(parseCsv('﻿a,"b,c","say ""hi"""\r\n1,2,3\n\n')).toEqual([
      ['a', 'b,c', 'say "hi"'],
      ['1', '2', '3'],
    ]);
  });

  it('round-trips export → import', () => {
    const db = sampleDb();
    db.students[1]!.name = 'Ben, "the" Brave';
    const csv = exportCsv(db);
    const plan = planImport(csv, db.settings.subjects);
    expect(plan.errors).toEqual([]);
    const next = applyImport(emptyDatabase(), plan, 'replace');
    expect(next.students.map((s) => s.name)).toEqual(db.students.map((s) => s.name));
    expect(next.students[0]!.results).toHaveLength(2);
    expect(next.students[3]!.results).toHaveLength(0);
  });

  it('neutralises formula cells on export', () => {
    const db = sampleDb();
    db.students[0]!.name = '=HYPERLINK("x")';
    expect(exportCsv(db)).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('reports row errors, accepts header aliases and creates new subjects', () => {
    const plan = planImport('ID,Full Name,Course,Grade\nS1,Ada,Mathematics,90\nS2,B,Art,50\nS3,Cy,Art,150\n,No Id,Art,1\nS4,Dee,Art,77', emptyDatabase().settings.subjects);
    expect(plan.errors.map((e) => e.line)).toEqual([3, 4, 5]);
    expect(plan.newSubjects).toEqual(['Art']);
    expect([...plan.students.keys()]).toEqual(['S1', 'S3', 'S4']);
  });

  it('merge updates existing students by ID', () => {
    const db = sampleDb();
    const plan = planImport('student_id,name,subject,score\nS2,Ben,Mathematics,65\nS9,New,Science,70', db.settings.subjects);
    const next = applyImport(db, plan, 'merge');
    expect(next.students).toHaveLength(5);
    expect(next.students.find((s) => s.code === 'S2')!.results[0]!.score).toBe(65);
    expect(db.students[1]!.results[0]!.score).toBe(55); // original untouched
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
    expect(db.students).toHaveLength(2);
    expect(db.students[0]!.results).toHaveLength(2);
    expect(db.settings.subjects.some((s) => s.name === 'Pottery')).toBe(true);
    expect(db.students[0]!.createdAt).toBe('2025-09-01T00:00:00.000Z');
  });

  it('accepts v2 backups and exports', () => {
    expect(migrate({ data: legacy, version: '2.0' }).students).toHaveLength(2);
    expect(migrate({ students: legacy, version: '2.0' }).students).toHaveLength(2);
  });

  it('validates v3 documents, dropping bad rows', () => {
    const db = sampleDb();
    const raw = JSON.parse(JSON.stringify(db));
    raw.students.push({ code: 'S1', name: 'Dup' }, { code: '', name: 'x' });
    raw.students[0].results.push({ subjectId: 'nope', score: 50 });
    const out = migrate(raw);
    expect(out.students).toHaveLength(4);
    expect(out.students[0]!.results).toHaveLength(2);
  });

  it('rejects unrelated files', () => {
    expect(() => migrate({ hello: 'world' })).toThrow(InvalidDataError);
  });
});
