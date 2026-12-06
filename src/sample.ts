import { round1, uid } from './grading';
import type { Database, Student } from './types';

const FIRST = ['Amara', 'Ben', 'Chen', 'Dilan', 'Elena', 'Farah', 'Gabriel', 'Hana', 'Isuru', 'Jonah', 'Kavya', 'Liam', 'Maya', 'Nadia', 'Omar', 'Priya', 'Quinn', 'Ravi', 'Sofia', 'Tariq', 'Uma', 'Victor', 'Wen', 'Yasmin'];
const LAST = ['Perera', 'Okafor', 'Silva', 'Nguyen', 'Haddad', 'Fernando', 'Kowalski', 'Mensah', 'Tanaka', 'Rossi', 'Jayasuriya', 'Lindqvist'];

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

/** Adds 24 clearly fictional students with 3–5 results each. Existing data is kept. */
export function withSampleData(db: Database): Database {
  const rand = mulberry32(42);
  const now = new Date().toISOString();
  const taken = new Set(db.students.map((s) => s.code));
  const students: Student[] = [];
  FIRST.forEach((first, i) => {
    const code = `DEMO-${String(i + 1).padStart(3, '0')}`;
    if (taken.has(code)) return;
    const ability = 45 + rand() * 45;
    const subjects = [...db.settings.subjects].sort(() => rand() - 0.5).slice(0, 3 + Math.floor(rand() * 3));
    students.push({
      id: uid(),
      code,
      name: `${first} ${LAST[Math.floor(rand() * LAST.length)]}`,
      createdAt: now,
      updatedAt: now,
      results: subjects.map((s) => ({ subjectId: s.id, score: round1(Math.max(12, Math.min(100, ability + (rand() - 0.5) * 30))), updatedAt: now })),
    });
  });
  return { ...db, students: [...db.students, ...students] };
}
