import { letterFor, standing, studentScore, type Standing } from '../grading';
import type { Database, Student } from '../types';
import { $, fmt, h } from './dom';
import { icon } from './icons';
import { flip } from './motion';
import { standingBadge } from './studentDetail';

export type SortKey = 'name' | 'code' | 'subjects' | 'score';

export interface TableState {
  query: string;
  subjectId: string | null;
  standing: Standing | 'all';
  sort: { key: SortKey; dir: 1 | -1 };
  page: number;
  pageSize: number;
  selected: Set<string>;
}

export interface TableHandlers {
  open: (id: string) => void;
  edit: (id: string) => void;
  remove: (id: string) => void;
  changed: () => void;
}

export function visibleStudents(db: Database, state: TableState): Student[] {
  const q = state.query.trim().toLowerCase();
  const rows = db.students.filter((s) => {
    if (q && !s.name.toLowerCase().includes(q) && !s.code.toLowerCase().includes(q)) return false;
    if (state.subjectId && !s.results.some((r) => r.subjectId === state.subjectId)) return false;
    if (state.standing !== 'all' && standing(studentScore(s, state.subjectId), db.settings.passMark) !== state.standing) return false;
    return true;
  });
  const { key, dir } = state.sort;
  const val = (s: Student): string | number => {
    if (key === 'name') return s.name.toLowerCase();
    if (key === 'code') return s.code.toLowerCase();
    if (key === 'subjects') return s.results.length;
    return studentScore(s, state.subjectId) ?? -1;
  };
  return rows.sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), undefined, { numeric: true });
    return c * dir || a.name.localeCompare(b.name);
  });
}

function buildRow(s: Student, db: Database, state: TableState, handlers: TableHandlers): HTMLTableRowElement {
  const score = studentScore(s, state.subjectId);
  const checked = state.selected.has(s.id);
  const check = h('input', { type: 'checkbox', 'aria-label': `Select ${s.name}`, checked });
  check.addEventListener('click', (e) => e.stopPropagation());
  check.addEventListener('change', () => {
    if (check.checked) state.selected.add(s.id);
    else state.selected.delete(s.id);
    row.classList.toggle('is-selected', check.checked);
    handlers.changed();
  });

  const nameBtn = h('button', { type: 'button', class: 'link-btn' }, s.name);
  nameBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    handlers.open(s.id);
  });

  const row = h(
    'tr',
    { dataset: { key: s.id }, class: checked ? 'is-selected' : '' },
    h('td', { class: 'col-check' }, check),
    h('td', { class: 'col-name' }, nameBtn),
    h('td', { class: 'col-code mono' }, s.code),
    h('td', { class: 'col-num num' }, String(s.results.length)),
    h('td', { class: 'col-num num col-score' }, fmt.pct(score)),
    h('td', { class: 'col-grade' }, score === null ? h('span', { class: 'muted' }, '—') : h('span', { class: 'grade-chip' }, letterFor(score, db.settings.bands))),
    h('td', null, standingBadge(score, db.settings.passMark)),
    h(
      'td',
      { class: 'col-actions' },
      h('button', { type: 'button', class: 'icon-btn icon-btn--sm', 'aria-label': `Edit ${s.name}`, title: 'Edit', onclick: (e: Event) => { e.stopPropagation(); handlers.edit(s.id); } }, icon('pencil', 15)),
      h('button', { type: 'button', class: 'icon-btn icon-btn--sm icon-btn--danger', 'aria-label': `Delete ${s.name}`, title: 'Delete', onclick: (e: Event) => { e.stopPropagation(); handlers.remove(s.id); } }, icon('trash', 15)),
    ),
  );
  row.addEventListener('click', () => handlers.open(s.id));
  return row;
}

/** Renders the current page of rows. Returns the filtered (all pages) list. */
export function renderTable(db: Database, state: TableState, handlers: TableHandlers, opts: { removing?: Set<string> } = {}): Promise<Student[]> {
  const all = visibleStudents(db, state);
  const pages = Math.max(1, Math.ceil(all.length / state.pageSize));
  state.page = Math.min(state.page, pages - 1);
  const pageRows = all.slice(state.page * state.pageSize, (state.page + 1) * state.pageSize);

  // Drop selections for students that no longer exist.
  const ids = new Set(db.students.map((s) => s.id));
  for (const id of state.selected) if (!ids.has(id)) state.selected.delete(id);

  const tbody = $('#student-rows');
  const done = flip(tbody, () => tbody.replaceChildren(...pageRows.map((s) => buildRow(s, db, state, handlers))), opts).then(() => all);

  // Header: sort indicators and select-all.
  for (const th of document.querySelectorAll<HTMLElement>('th[data-sort]')) {
    const active = th.dataset.sort === state.sort.key;
    th.setAttribute('aria-sort', active ? (state.sort.dir === 1 ? 'ascending' : 'descending') : 'none');
    const btn = th.querySelector('button')!;
    btn.querySelector('.icon')?.remove();
    btn.append(icon(active ? (state.sort.dir === 1 ? 'arrowUp' : 'arrowDown') : 'arrowUpDown', 13));
  }
  const selectAll = $('#select-all') as HTMLInputElement;
  const onPage = pageRows.filter((s) => state.selected.has(s.id)).length;
  selectAll.checked = pageRows.length > 0 && onPage === pageRows.length;
  selectAll.indeterminate = onPage > 0 && onPage < pageRows.length;
  selectAll.disabled = pageRows.length === 0;

  // Empty state is rendered by the caller (it differs for "no data" vs "no matches").
  renderPager(all.length, pages, state, handlers);
  return done;
}

function renderPager(total: number, pages: number, state: TableState, handlers: TableHandlers): void {
  const pager = $('#pager');
  if (total === 0) {
    pager.replaceChildren();
    return;
  }
  const from = state.page * state.pageSize + 1;
  const to = Math.min(total, from + state.pageSize - 1);
  const go = (p: number) => () => {
    state.page = p;
    handlers.changed();
  };
  const sizeSelect = h('select', { class: 'input input--inline input--sm', 'aria-label': 'Rows per page' }, ...[10, 25, 50, 100].map((n) => h('option', { value: String(n), selected: n === state.pageSize }, `${n} per page`)));
  sizeSelect.addEventListener('change', () => {
    state.pageSize = Number(sizeSelect.value);
    state.page = 0;
    handlers.changed();
  });
  pager.replaceChildren(
    h('span', { class: 'muted' }, `${from}–${to} of ${total}`),
    sizeSelect,
    h(
      'div',
      { class: 'pager__nav' },
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Previous page', disabled: state.page === 0, onclick: go(state.page - 1) }, icon('chevronLeft', 16)),
      h('span', { class: 'muted num' }, `Page ${state.page + 1} of ${pages}`),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Next page', disabled: state.page >= pages - 1, onclick: go(state.page + 1) }, icon('chevronRight', 16)),
    ),
  );
}
