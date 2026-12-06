import { findResult, inScope, letterFor, parseScore, scopeScore, standing, type Standing } from '../grading';
import { prefs, savePrefs, type OptionalColumn } from '../prefs';
import type { Database, Scope, Student } from '../types';
import { avatar } from './avatar';
import { $, fmt, h } from './dom';
import { icon } from './icons';
import { flip } from './motion';
import { standingBadge } from './studentDetail';

export type SortKey = 'name' | 'code' | 'group' | 'subjects' | 'score';

export interface TableState {
  scope: Scope;
  query: string;
  standing: Standing | 'all';
  sort: { key: SortKey; dir: 1 | -1 };
  page: number;
  selected: Set<string>;
  /** Student whose score cell should open for editing after the next render. */
  editNext: string | null;
}

export interface TableHandlers {
  open: (id: string) => void;
  edit: (id: string) => void;
  remove: (id: string) => void;
  setScore: (studentId: string, score: number | null) => void;
  changed: () => void;
}

/** Inline editing needs one concrete result: a single subject in a single term. */
export const canEditInline = (scope: Scope): boolean => scope.subjectId !== null && scope.termId !== 'all';

function resultCount(s: Student, scope: Scope): number {
  return scope.termId === 'all' ? new Set(s.results.map((r) => r.subjectId)).size : s.results.filter((r) => r.termId === scope.termId).length;
}

export function visibleStudents(db: Database, state: TableState): Student[] {
  const { scope } = state;
  const q = state.query.trim().toLowerCase();
  const scoreOf = new Map<string, number | null>();
  const score = (s: Student) => {
    if (!scoreOf.has(s.id)) scoreOf.set(s.id, scopeScore(s, scope, db.settings.subjects));
    return scoreOf.get(s.id)!;
  };
  const rows = db.students.filter((s) => {
    if (!inScope(s, scope)) return false;
    if (q && !s.name.toLowerCase().includes(q) && !s.code.toLowerCase().includes(q)) return false;
    if (state.standing !== 'all' && standing(score(s), db.settings.passMark) !== state.standing) return false;
    return true;
  });
  const { key, dir } = state.sort;
  const val = (s: Student): string | number => {
    if (key === 'name') return s.name.toLowerCase();
    if (key === 'code') return s.code.toLowerCase();
    if (key === 'group') return s.group.toLowerCase() || '￿';
    if (key === 'subjects') return resultCount(s, scope);
    return score(s) ?? -1;
  };
  return rows.sort((a, b) => {
    const va = val(a);
    const vb = val(b);
    const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), undefined, { numeric: true });
    return c * dir || a.name.localeCompare(b.name);
  });
}

function scoreCell(s: Student, db: Database, state: TableState, handlers: TableHandlers, score: number | null): HTMLTableCellElement {
  const td = h('td', { class: 'col-num num col-score' });
  if (!canEditInline(state.scope)) {
    td.textContent = fmt.pct(score);
    return td;
  }
  const btn = h('button', { type: 'button', class: 'score-edit', 'aria-label': `Edit score for ${s.name}`, title: 'Click to edit · Enter saves and moves down' }, score === null ? h('span', { class: 'muted' }, 'Add') : fmt.pct(score));
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    openEditor(td, s, db, state, handlers);
  });
  td.append(btn);
  return td;
}

/** Turns a score cell into an input. Enter/Tab save and move to the next row; Escape cancels. */
function openEditor(td: HTMLElement, s: Student, db: Database, state: TableState, handlers: TableHandlers): void {
  const { subjectId, termId } = state.scope;
  const current = findResult(s, subjectId!, termId)?.score;
  const input = h('input', { class: 'input input--cell', type: 'text', inputmode: 'decimal', value: current === undefined ? '' : String(current), 'aria-label': `Score for ${s.name}`, autocomplete: 'off' });
  td.replaceChildren(input);
  td.classList.add('is-editing');
  input.focus();
  input.select();

  let done = false;
  const neighbour = (step: 1 | -1): string | null => {
    const ids = [...document.querySelectorAll<HTMLElement>('#student-rows tr[data-key]')].map((r) => r.dataset.key!);
    return ids[ids.indexOf(s.id) + step] ?? null;
  };
  const finish = (save: boolean, move: 1 | -1 | 0, jumpTo: string | null = null) => {
    if (done) return;
    const raw = input.value.trim();
    const score = raw === '' ? null : parseScore(raw);
    if (save && raw !== '' && score === null) {
      input.setAttribute('aria-invalid', '');
      input.title = 'Enter a number from 0 to 100';
      input.select();
      return;
    }
    done = true;
    state.editNext = jumpTo ?? (move ? neighbour(move) : null);
    const changed = save && score !== (current ?? null);
    if (changed) handlers.setScore(s.id, score);
    else if (state.editNext) handlers.changed();
    else {
      td.classList.remove('is-editing');
      td.replaceChildren(scoreCell(s, db, state, handlers, scopeScore(s, state.scope, db.settings.subjects)).firstChild!);
    }
  };
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true, e.shiftKey ? -1 : 1);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      finish(true, e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish(false, 0);
    }
  });
  input.addEventListener('blur', (e) => {
    // Clicking another score cell: save this one, then open that one after the re-render.
    const next = (e.relatedTarget as HTMLElement | null)?.closest<HTMLElement>('tr[data-key]');
    const target = next && (e.relatedTarget as HTMLElement).classList.contains('score-edit') ? next.dataset.key! : null;
    finish(true, 0, target);
  });
}

function buildRow(s: Student, db: Database, state: TableState, handlers: TableHandlers, hidden: Set<OptionalColumn>): HTMLTableRowElement {
  const score = scopeScore(s, state.scope, db.settings.subjects);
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

  const cell = (col: OptionalColumn, el: HTMLTableCellElement) => (hidden.has(col) ? null : el);
  const row = h(
    'tr',
    { dataset: { key: s.id }, class: checked ? 'is-selected' : '' },
    h('td', { class: 'col-check' }, check),
    h('td', { class: 'col-name' }, h('div', { class: 'name-cell' }, avatar(s.name, s.id), nameBtn)),
    cell('code', h('td', { class: 'col-code mono' }, s.code)),
    cell('group', h('td', { class: 'col-group' }, s.group || h('span', { class: 'muted' }, '—'))),
    cell('subjects', h('td', { class: 'col-num num col-subjects' }, String(resultCount(s, state.scope)))),
    scoreCell(s, db, state, handlers, score),
    cell('grade', h('td', { class: 'col-grade' }, score === null ? h('span', { class: 'muted' }, '—') : h('span', { class: 'grade-chip' }, letterFor(score, db.settings.bands)))),
    cell('standing', h('td', { class: 'col-standing' }, standingBadge(score, db.settings.passMark))),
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

/** Renders the current page of rows. Resolves with the filtered (all pages) list. */
export function renderTable(db: Database, state: TableState, handlers: TableHandlers, opts: { removing?: Set<string> } = {}): Promise<Student[]> {
  const all = visibleStudents(db, state);
  const pages = Math.max(1, Math.ceil(all.length / prefs.pageSize));
  // Keep the row being edited on screen when moving past a page boundary.
  if (state.editNext) {
    const idx = all.findIndex((s) => s.id === state.editNext);
    if (idx >= 0) state.page = Math.floor(idx / prefs.pageSize);
  }
  state.page = Math.min(state.page, pages - 1);
  const pageRows = all.slice(state.page * prefs.pageSize, (state.page + 1) * prefs.pageSize);
  const hidden = new Set(prefs.hidden);

  const ids = new Set(db.students.map((s) => s.id));
  for (const id of state.selected) if (!ids.has(id)) state.selected.delete(id);

  const table = $('#student-table');
  table.classList.toggle('table--compact', prefs.density === 'compact');
  table.classList.toggle('table--editable', canEditInline(state.scope));
  for (const th of table.querySelectorAll<HTMLElement>('th[data-col]')) th.hidden = hidden.has(th.dataset.col as OptionalColumn);

  const tbody = $('#student-rows');
  const done = flip(tbody, () => tbody.replaceChildren(...pageRows.map((s) => buildRow(s, db, state, handlers, hidden))), opts).then(() => {
    if (state.editNext) {
      const id = state.editNext;
      state.editNext = null;
      const row = tbody.querySelector<HTMLElement>(`tr[data-key="${CSS.escape(id)}"]`);
      const td = row?.querySelector<HTMLElement>('.col-score');
      const student = db.students.find((s) => s.id === id);
      if (td && student) openEditor(td, student, db, state, handlers);
    }
    return all;
  });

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

  renderPager(all.length, pages, state, handlers);
  return done;
}

function renderPager(total: number, pages: number, state: TableState, handlers: TableHandlers): void {
  const pager = $('#pager');
  if (total === 0) {
    pager.replaceChildren();
    return;
  }
  const from = state.page * prefs.pageSize + 1;
  const to = Math.min(total, from + prefs.pageSize - 1);
  const go = (p: number) => () => {
    state.page = p;
    handlers.changed();
  };
  const sizeSelect = h('select', { class: 'input input--inline input--sm', 'aria-label': 'Rows per page' }, ...[10, 25, 50, 100].map((n) => h('option', { value: String(n), selected: n === prefs.pageSize }, `${n} per page`)));
  sizeSelect.addEventListener('change', () => {
    savePrefs({ pageSize: Number(sizeSelect.value) });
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
