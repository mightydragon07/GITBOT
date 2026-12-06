import type { Scope } from './types';

/** Per-device view preferences. Not part of the gradebook, so never synced or backed up. */
export type Density = 'comfortable' | 'compact';
export const OPTIONAL_COLUMNS = ['code', 'group', 'subjects', 'grade', 'standing'] as const;
export type OptionalColumn = (typeof OPTIONAL_COLUMNS)[number];
export const COLUMN_LABELS: Record<OptionalColumn, string> = { code: 'Student ID', group: 'Class', subjects: 'Subjects', grade: 'Grade', standing: 'Standing' };

export interface Prefs {
  density: Density;
  hidden: OptionalColumn[];
  pageSize: number;
  tourDone: boolean;
  scope: Scope | null;
}

const KEY = 'veritas:prefs';
const DEFAULTS: Prefs = { density: 'comfortable', hidden: [], pageSize: 25, tourDone: false, scope: null };

function load(): Prefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    return {
      density: raw.density === 'compact' ? 'compact' : 'comfortable',
      hidden: Array.isArray(raw.hidden) ? raw.hidden.filter((c): c is OptionalColumn => (OPTIONAL_COLUMNS as readonly string[]).includes(c)) : [],
      pageSize: [10, 25, 50, 100].includes(Number(raw.pageSize)) ? Number(raw.pageSize) : DEFAULTS.pageSize,
      tourDone: raw.tourDone === true,
      scope: raw.scope && typeof raw.scope === 'object' ? (raw.scope as Scope) : null,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export const prefs: Prefs = load();

export function savePrefs(patch: Partial<Prefs>): void {
  Object.assign(prefs, patch);
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* private mode or full storage: preferences just won't persist */
  }
}
