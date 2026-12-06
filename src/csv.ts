import { parseScore, uid } from './grading';
import type { Database, Student, Subject } from './types';

/** RFC 4180 parser: quoted fields, escaped quotes, CRLF/LF, and a leading BOM. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field === '') inQuotes = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

function escapeCell(value: string): string {
  // Prefix formula-looking cells so spreadsheet apps don't execute them.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows: (string | number)[][]): string {
  return rows.map((r) => r.map((c) => escapeCell(String(c))).join(',')).join('\r\n') + '\r\n';
}

export const CSV_HEADER = ['student_id', 'name', 'subject', 'score'] as const;

/** One row per result; students without results get one row with blank subject/score. */
export function exportCsv(db: Database, students: Student[] = db.students): string {
  const names = new Map(db.settings.subjects.map((s) => [s.id, s.name]));
  const rows: (string | number)[][] = [[...CSV_HEADER]];
  for (const s of students) {
    if (s.results.length === 0) rows.push([s.code, s.name, '', '']);
    for (const r of s.results) rows.push([s.code, s.name, names.get(r.subjectId) ?? '', r.score]);
  }
  return toCsv(rows);
}

export interface ImportRowError {
  line: number;
  message: string;
}

export interface ImportPlan {
  /** Parsed students keyed by code; results reference subjects by name until applied. */
  students: Map<string, { code: string; name: string; results: Map<string, number> }>;
  newSubjects: string[];
  errors: ImportRowError[];
  rowCount: number;
}

const HEADER_ALIASES: Record<(typeof CSV_HEADER)[number], string[]> = {
  student_id: ['student_id', 'student id', 'id', 'code', 'student number', 'student_no'],
  name: ['name', 'full name', 'student', 'student name'],
  subject: ['subject', 'course', 'module', 'course module'],
  score: ['score', 'grade', 'mark', 'percentage', 'performance score'],
};

export function planImport(text: string, existingSubjects: Subject[]): ImportPlan {
  const rows = parseCsv(text);
  const plan: ImportPlan = { students: new Map(), newSubjects: [], errors: [], rowCount: 0 };
  const header = rows[0]?.map((h) => h.trim().toLowerCase());
  if (!header) {
    plan.errors.push({ line: 1, message: 'The file is empty.' });
    return plan;
  }

  const col = {} as Record<(typeof CSV_HEADER)[number], number>;
  for (const key of CSV_HEADER) {
    col[key] = header.findIndex((h) => HEADER_ALIASES[key].includes(h));
  }
  const missing = (['student_id', 'name'] as const).filter((k) => col[k] < 0);
  if (missing.length) {
    plan.errors.push({ line: 1, message: `Missing required column(s): ${missing.join(', ')}. Expected: ${CSV_HEADER.join(', ')}.` });
    return plan;
  }

  const known = new Map(existingSubjects.map((s) => [s.name.toLowerCase(), s.name]));
  const fresh = new Map<string, string>();

  rows.slice(1).forEach((cells, i) => {
    const line = i + 2;
    plan.rowCount++;
    const get = (k: (typeof CSV_HEADER)[number]) => (col[k] >= 0 ? (cells[col[k]] ?? '').trim() : '');
    const code = get('student_id');
    const name = get('name');
    const subjectRaw = get('subject');
    const scoreRaw = get('score');

    if (!code) return plan.errors.push({ line, message: 'Student ID is blank.' });
    if (name.length < 2) return plan.errors.push({ line, message: `Name for ${code} is missing or too short.` });

    const entry = plan.students.get(code) ?? { code, name, results: new Map<string, number>() };
    if (entry.name !== name) {
      plan.errors.push({ line, message: `Student ID ${code} appears with two names ("${entry.name}" and "${name}"); kept the first.` });
    }
    plan.students.set(code, entry);

    if (!subjectRaw && !scoreRaw) return;
    if (!subjectRaw) return plan.errors.push({ line, message: `Score given for ${code} without a subject.` });
    const score = parseScore(scoreRaw);
    if (score === null) return plan.errors.push({ line, message: `Score "${scoreRaw}" for ${code} must be a number from 0 to 100.` });

    const lower = subjectRaw.toLowerCase();
    let subjectName = known.get(lower) ?? fresh.get(lower);
    if (!subjectName) {
      subjectName = subjectRaw;
      fresh.set(lower, subjectRaw);
    }
    entry.results.set(subjectName, score);
  });

  plan.newSubjects = [...fresh.values()];
  return plan;
}

/** Applies a plan to a copy of the database. `merge` updates matching IDs and adds the rest. */
export function applyImport(db: Database, plan: ImportPlan, mode: 'merge' | 'replace'): Database {
  const now = new Date().toISOString();
  const subjects = [...db.settings.subjects, ...plan.newSubjects.map((name) => ({ id: uid(), name }))];
  const byName = new Map(subjects.map((s) => [s.name.toLowerCase(), s.id]));
  const base = mode === 'replace' ? [] : db.students.map((s) => ({ ...s, results: s.results.map((r) => ({ ...r })) }));
  const byCode = new Map(base.map((s) => [s.code, s]));

  for (const incoming of plan.students.values()) {
    let student = byCode.get(incoming.code);
    if (!student) {
      student = { id: uid(), code: incoming.code, name: incoming.name, results: [], createdAt: now, updatedAt: now };
      base.push(student);
      byCode.set(student.code, student);
    } else {
      student.name = incoming.name;
      student.updatedAt = now;
    }
    for (const [subject, score] of incoming.results) {
      const subjectId = byName.get(subject.toLowerCase())!;
      const existing = student.results.find((r) => r.subjectId === subjectId);
      if (existing) Object.assign(existing, { score, updatedAt: now });
      else student.results.push({ subjectId, score, updatedAt: now });
    }
  }
  return { ...db, students: base, settings: { ...db.settings, subjects }, updatedAt: now };
}
