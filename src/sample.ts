import { clamp, round1, uid } from './grading';
import type { Database, Student, Term } from './types';

const FIRST = ['Amara', 'Ben', 'Chen', 'Dilan', 'Elena', 'Farah', 'Gabriel', 'Hana', 'Isuru', 'Jonah', 'Kavya', 'Liam', 'Maya', 'Nadia', 'Omar', 'Priya', 'Quinn', 'Ravi', 'Sofia', 'Tariq', 'Uma', 'Victor', 'Wen', 'Yasmin'];
const LAST = ['Perera', 'Okafor', 'Silva', 'Nguyen', 'Haddad', 'Fernando', 'Kowalski', 'Mensah', 'Tanaka', 'Rossi', 'Jayasuriya', 'Lindqvist'];
const SAMPLE_TERMS = ['Term 1', 'Term 2', 'Term 3'];

/** Small deterministic PRNG so the sample set is the same every time. */
function mulberry32(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Adds 24 clearly fictional students (IDs DEMO-001…) in two classes with results across
 * three terms, each with their own trajectory. Existing data is kept; missing terms are added.
 */
export function withSampleData(db: Database): Database {
  const rand = mulberry32(42);
  const now = new Date().toISOString();
  const terms: Term[] = [...db.settings.terms];
  for (const name of SAMPLE_TERMS) if (!terms.some((t) => t.name === name)) terms.push({ id: uid(), name });
  const sampleTerms = SAMPLE_TERMS.map((n) => terms.find((t) => t.name === n)!);

  const taken = new Set(db.students.map((s) => s.code));
  const students: Student[] = [];
  FIRST.forEach((first, i) => {
    const code = `DEMO-${String(i + 1).padStart(3, '0')}`;
    if (taken.has(code)) return;
    const ability = 48 + rand() * 42;
    const drift = (rand() - 0.5) * 16; // per-term trend
    const subjects = shuffle(db.settings.subjects, rand).slice(0, 3 + Math.floor(rand() * 3));
    const results = sampleTerms.flatMap((term, t) =>
      subjects.map((s) => ({ subjectId: s.id, termId: term.id, score: round1(clamp(ability + drift * (t - 1) + (rand() - 0.5) * 22, 12, 100)), updatedAt: now })),
    );
    students.push({ id: uid(), code, name: `${first} ${LAST[Math.floor(rand() * LAST.length)]}`, group: i % 2 === 0 ? '10A' : '10B', createdAt: now, updatedAt: now, results });
  });
  return { ...db, settings: { ...db.settings, terms }, students: [...db.students, ...students] };
}
