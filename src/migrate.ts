import { defaultSettings, normalizeBands, parseScore, round1, uid } from './grading';
import type { Database, GradeBand, Result, Settings, Student, Subject, ThemePreference } from './types';

/** Shape written by the previous (v2) app to `nexus_students`. */
interface LegacyStudent {
  name: string;
  id: string;
  grade: number;
  course: string;
  dateAdded?: string;
  lastModified?: string;
}

export class InvalidDataError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const iso = (v: unknown): string => {
  const s = str(v);
  return s && !Number.isNaN(Date.parse(s)) ? s : new Date().toISOString();
};

function isLegacyStudent(v: unknown): v is LegacyStudent {
  return isObj(v) && typeof v.name === 'string' && typeof v.id === 'string' && typeof v.course === 'string' && v.grade !== undefined;
}

export function fromLegacy(list: LegacyStudent[]): Database {
  const settings = defaultSettings();
  const byName = new Map(settings.subjects.map((s) => [s.name.toLowerCase(), s.id]));
  const byCode = new Map<string, Student>();

  for (const old of list) {
    const code = old.id.trim();
    if (!code) continue;
    const courseKey = old.course.trim().toLowerCase();
    let subjectId = byName.get(courseKey);
    if (!subjectId && courseKey) {
      subjectId = uid();
      settings.subjects.push({ id: subjectId, name: old.course.trim() });
      byName.set(courseKey, subjectId);
    }
    const score = parseScore(String(old.grade));
    const created = iso(old.dateAdded);
    const updated = iso(old.lastModified ?? old.dateAdded);
    const student = byCode.get(code) ?? { id: uid(), code, name: old.name.trim(), results: [], createdAt: created, updatedAt: updated };
    if (subjectId && score !== null && !student.results.some((r) => r.subjectId === subjectId)) {
      student.results.push({ subjectId, score, updatedAt: updated });
    }
    byCode.set(code, student);
  }
  return { version: 3, students: [...byCode.values()], settings, updatedAt: new Date().toISOString() };
}

function validateSettings(raw: unknown): Settings {
  const base = defaultSettings();
  if (!isObj(raw)) return base;
  const subjects: Subject[] = Array.isArray(raw.subjects)
    ? raw.subjects.filter(isObj).map((s) => ({ id: str(s.id) || uid(), name: str(s.name).trim() })).filter((s) => s.name)
    : base.subjects;
  const bands: GradeBand[] = Array.isArray(raw.bands)
    ? normalizeBands(raw.bands.filter(isObj).map((b) => ({ letter: str(b.letter), min: Number(b.min) })))
    : base.bands;
  const passMark = Number(raw.passMark);
  const theme: ThemePreference = raw.theme === 'light' || raw.theme === 'dark' ? raw.theme : 'system';
  return {
    passMark: Number.isFinite(passMark) && passMark >= 0 && passMark <= 100 ? round1(passMark) : base.passMark,
    bands,
    subjects: subjects.length ? subjects : base.subjects,
    theme,
  };
}

function validateV3(raw: Record<string, unknown>): Database {
  const settings = validateSettings(raw.settings);
  const subjectIds = new Set(settings.subjects.map((s) => s.id));
  const seen = new Set<string>();
  const students: Student[] = [];
  for (const s of Array.isArray(raw.students) ? raw.students : []) {
    if (!isObj(s)) continue;
    const code = str(s.code).trim();
    const name = str(s.name).trim();
    if (!code || !name || seen.has(code)) continue;
    seen.add(code);
    const results: Result[] = [];
    for (const r of Array.isArray(s.results) ? s.results : []) {
      if (!isObj(r)) continue;
      const subjectId = str(r.subjectId);
      const score = parseScore(String(r.score));
      if (subjectIds.has(subjectId) && score !== null && !results.some((x) => x.subjectId === subjectId)) {
        results.push({ subjectId, score, updatedAt: iso(r.updatedAt) });
      }
    }
    students.push({ id: str(s.id) || uid(), code, name, results, createdAt: iso(s.createdAt), updatedAt: iso(s.updatedAt) });
  }
  return { version: 3, students, settings, updatedAt: iso(raw.updatedAt) };
}

/**
 * Turns anything this app has ever saved or exported into a valid v3 database:
 * v3 documents, v2 `nexus_students` arrays, v2 `nexus_backup` objects and v2 JSON exports.
 */
export function migrate(raw: unknown): Database {
  if (isObj(raw) && raw.version === 3) return validateV3(raw);
  if (Array.isArray(raw) && raw.every(isLegacyStudent)) return fromLegacy(raw);
  if (isObj(raw) && Array.isArray(raw.data) && raw.data.every(isLegacyStudent)) return fromLegacy(raw.data);
  if (isObj(raw) && Array.isArray(raw.students) && raw.students.every(isLegacyStudent)) return fromLegacy(raw.students);
  throw new InvalidDataError('This file is not a Veritas Engine backup.');
}
