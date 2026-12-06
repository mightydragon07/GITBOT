import '@fontsource-variable/inter';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/layout.css';
import './styles/print.css';

import { exportCsv } from './csv';
import { subjectName } from './grading';
import { withSampleData } from './sample';
import { distribution, subjectStats, summarize } from './stats';
import { store, type ChangeKind } from './store';
import type { Database, ThemePreference } from './types';
import { renderDistribution, renderSubjectChart } from './ui/charts';
import { confirmDialog } from './ui/dialog';
import { $, download, fmt, h } from './ui/dom';
import { icon } from './ui/icons';
import { openImport } from './ui/importDialog';
import { tweenNumber } from './ui/motion';
import { openSettings } from './ui/settings';
import { openStudentDetail } from './ui/studentDetail';
import { openStudentForm } from './ui/studentForm';
import { renderTable, visibleStudents, type SortKey, type TableHandlers, type TableState } from './ui/table';
import { toast } from './ui/toast';

const state: TableState = {
  query: '',
  subjectId: null,
  standing: 'all',
  sort: { key: 'name', dir: 1 },
  page: 0,
  pageSize: 25,
  selected: new Set(),
};
const chartTables = { dist: false, subj: false };

// ---------- Theme ----------

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function applyTheme(pref: ThemePreference): void {
  if (pref === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = pref;
  const effective = pref === 'system' ? (darkQuery.matches ? 'dark' : 'light') : pref;
  const btn = $('#theme-toggle');
  btn.replaceChildren(icon(effective === 'dark' ? 'sun' : 'moon', 18));
  btn.setAttribute('aria-label', effective === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
}

// ---------- Rendering ----------

const handlers: TableHandlers = {
  open: (id) => openStudentDetail(id),
  edit: (id) => {
    const s = store.db.students.find((x) => x.id === id);
    if (s) openStudentForm(s);
  },
  remove: async (id) => {
    const s = store.db.students.find((x) => x.id === id);
    if (!s) return;
    if (!(await confirmDialog({ title: `Delete ${s.name}?`, message: 'Their results will be removed. You can undo this for a few seconds.', confirmLabel: 'Delete student', danger: true }))) return;
    deleteWithUndo(new Set([id]), `Deleted ${s.name}`);
  },
  changed: () => renderStudents(store.db),
};

let pendingRemoval: Set<string> | undefined;

function deleteWithUndo(ids: Set<string>, message: string): void {
  pendingRemoval = ids;
  const undo = store.deleteStudents(ids);
  toast(message, { action: { label: 'Undo', run: undo } });
}

function renderScope(db: Database): void {
  const select = $('#scope-subject') as HTMLSelectElement;
  if (state.subjectId && !db.settings.subjects.some((s) => s.id === state.subjectId)) state.subjectId = null;
  select.replaceChildren(
    h('option', { value: '', selected: state.subjectId === null }, 'All subjects (student averages)'),
    ...db.settings.subjects.map((s) => h('option', { value: s.id, selected: s.id === state.subjectId }, s.name)),
  );
}

function renderTiles(db: Database): void {
  const sum = summarize(db, state.subjectId);
  const scoped = state.subjectId !== null;
  const subject = scoped ? subjectName(db.settings.subjects, state.subjectId!) : '';

  tweenNumber($('#t-students'), scoped ? sum.graded : sum.students, (n) => String(Math.round(n ?? 0)));
  $('#t-students-sub').textContent = scoped ? `taking ${subject}` : sum.students === sum.graded ? 'all with results' : `${sum.graded} with results`;

  $('#t-mean-label').textContent = scoped ? `${subject} average` : 'Class average';
  tweenNumber($('#t-mean'), sum.mean, fmt.pct);
  $('#t-mean-sub').textContent = sum.mean === null ? 'No results yet' : `Median ${fmt.pct(sum.median)} · SD ${fmt.score(sum.stdDev)}`;

  tweenNumber($('#t-pass'), sum.passRate, fmt.pct);
  $('#t-pass-meter').style.setProperty('--value', `${sum.passRate ?? 0}%`);
  $('#t-pass-sub').textContent = sum.passRate === null ? `Pass mark ${db.settings.passMark}%` : `${Math.round(((sum.passRate ?? 0) / 100) * sum.graded)} of ${sum.graded} at or above ${db.settings.passMark}%`;

  const top = $('#t-top');
  const next = sum.top?.name ?? '—';
  if (top.textContent !== next) {
    top.textContent = next;
    top.animate?.([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }
  top.title = next;
  $('#t-top-sub').textContent = sum.top ? `${fmt.pct(sum.top.score)} ${scoped ? 'in ' + subject : 'average'}` : '';
}

function renderCharts(db: Database): void {
  const scopeLabel = state.subjectId ? subjectName(db.settings.subjects, state.subjectId) : 'student averages';
  $('#dist-sub').textContent = state.subjectId ? `Students per grade in ${scopeLabel}` : 'Students per grade, by average';
  renderDistribution($('#chart-dist'), distribution(db, state.subjectId), scopeLabel, chartTables.dist);
  renderSubjectChart($('#chart-subj'), subjectStats(db), db.settings.passMark, chartTables.subj);
}

function renderEmpty(db: Database, shown: number): void {
  const empty = $('#empty');
  const table = $('#student-table');
  if (shown > 0) {
    empty.hidden = true;
    table.hidden = false;
    return;
  }
  table.hidden = db.students.length === 0;
  empty.hidden = false;
  if (db.students.length === 0) {
    empty.replaceChildren(
      h('div', { class: 'empty__icon' }, icon('users', 24)),
      h('h3', null, 'No students yet'),
      h('p', { class: 'muted' }, 'Add your first student, import a CSV, or explore with sample data.'),
      h(
        'div',
        { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn btn--primary', onclick: () => openStudentForm() }, icon('plus', 16), 'Add student'),
        h('button', { type: 'button', class: 'btn btn--secondary', onclick: () => void openImport() }, icon('upload', 16), 'Import CSV'),
        h('button', {
          type: 'button',
          class: 'btn btn--ghost',
          onclick: () => {
            store.replace(withSampleData(store.db));
            toast('Loaded 24 fictional sample students (IDs start with DEMO-)', { tone: 'success' });
          },
        }, icon('sparkles', 16), 'Load sample data'),
      ),
    );
  } else {
    empty.replaceChildren(
      h('h3', null, 'No matching students'),
      h('p', { class: 'muted' }, 'Try a different search or filter.'),
      h('button', { type: 'button', class: 'btn btn--secondary', onclick: resetFilters }, 'Clear filters'),
    );
  }
}

function renderBulkbar(): void {
  const bar = $('#bulkbar');
  const n = state.selected.size;
  const wasHidden = bar.hidden;
  bar.hidden = n === 0;
  $('#bulk-count').textContent = `${n} selected`;
  if (wasHidden && n > 0) bar.animate?.([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'ease-out' });
}

function renderStudents(db: Database, removing?: Set<string>): void {
  $('#score-col-label').firstChild!.textContent = state.subjectId ? 'Score' : 'Average';
  void renderTable(db, state, handlers, { removing }).then((all) => renderEmpty(db, all.length));
  renderBulkbar();
  const btnExport = $('#btn-export') as HTMLButtonElement;
  btnExport.disabled = db.students.length === 0;
}

function render(db: Database, kind: ChangeKind | 'view' = 'view'): void {
  if (kind !== 'students' && kind !== 'view') {
    renderScope(db);
    applyTheme(db.settings.theme);
  }
  renderTiles(db);
  renderCharts(db);
  renderStudents(db, pendingRemoval);
  pendingRemoval = undefined;
}

function resetFilters(): void {
  state.query = '';
  state.standing = 'all';
  state.page = 0;
  ($('#search') as HTMLInputElement).value = '';
  ($('#filter-standing') as HTMLSelectElement).value = 'all';
  renderStudents(store.db);
}

// ---------- Save status ----------

function renderSaveStatus(): void {
  const el = $('#save-status') as HTMLButtonElement;
  const s = store.status;
  const cloudOn = store.cloudUser !== null;
  el.className = `save-status save-status--${s.kind}`;
  el.disabled = s.kind !== 'error';
  let text: string;
  if (s.kind === 'saving') text = cloudOn ? 'Syncing…' : 'Saving…';
  else if (s.kind === 'saved') text = `${cloudOn ? 'Synced' : 'Saved'} ${fmt.relative(s.at)}`;
  else if (s.kind === 'error') text = navigator.onLine ? 'Sync failed — retry' : 'Offline';
  else text = cloudOn ? 'Synced' : store.db.students.length ? 'Saved on this device' : 'Ready';
  el.replaceChildren(icon(s.kind === 'error' ? 'cloudOff' : cloudOn ? 'cloud' : 'check', 14), h('span', null, text));
  el.title = s.kind === 'error' ? s.message : cloudOn ? `Signed in as ${store.cloudUser!.email}` : 'Data is stored in this browser';
}

// ---------- Wiring ----------

function wire(): void {
  $('#open-settings').append(icon('settings', 18));
  $('#open-settings').addEventListener('click', openSettings);
  $('#search-icon').append(icon('search', 16));
  $('#btn-add').append(icon('plus', 16), h('span', null, 'Add student'));
  $('#btn-import').append(icon('upload', 16), h('span', null, 'Import'));
  $('#btn-export').append(icon('download', 16), h('span', null, 'Export CSV'));
  $('#year').textContent = String(new Date().getFullYear());

  $('#btn-add').addEventListener('click', () => openStudentForm());
  $('#btn-import').addEventListener('click', () => void openImport());
  $('#btn-export').addEventListener('click', () => {
    const rows = visibleStudents(store.db, state);
    download(`veritas-students-${fmt.today()}.csv`, exportCsv(store.db, rows), 'text/csv');
    toast(`Exported ${rows.length} student${rows.length === 1 ? '' : 's'}${rows.length < store.db.students.length ? ' (current filter)' : ''}`, { tone: 'success' });
  });

  $('#theme-toggle').addEventListener('click', () => {
    const current = document.documentElement.dataset.theme ?? (darkQuery.matches ? 'dark' : 'light');
    store.updateSettings({ ...store.db.settings, theme: current === 'dark' ? 'light' : 'dark' });
  });
  darkQuery.addEventListener('change', () => applyTheme(store.db.settings.theme));

  let searchTimer = 0;
  $('#search').addEventListener('input', (e) => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      state.query = (e.target as HTMLInputElement).value;
      state.page = 0;
      renderStudents(store.db);
    }, 120);
  });
  $('#filter-standing').addEventListener('change', (e) => {
    state.standing = (e.target as HTMLSelectElement).value as TableState['standing'];
    state.page = 0;
    renderStudents(store.db);
  });
  $('#scope-subject').addEventListener('change', (e) => {
    state.subjectId = (e.target as HTMLSelectElement).value || null;
    state.page = 0;
    render(store.db);
  });

  for (const th of document.querySelectorAll<HTMLElement>('th[data-sort]')) {
    th.querySelector('button')!.addEventListener('click', () => {
      const key = th.dataset.sort as SortKey;
      state.sort = state.sort.key === key ? { key, dir: state.sort.dir === 1 ? -1 : 1 } : { key, dir: key === 'score' || key === 'subjects' ? -1 : 1 };
      renderStudents(store.db);
    });
  }

  ($('#select-all') as HTMLInputElement).addEventListener('change', (e) => {
    const on = (e.target as HTMLInputElement).checked;
    const page = visibleStudents(store.db, state).slice(state.page * state.pageSize, (state.page + 1) * state.pageSize);
    for (const s of page) on ? state.selected.add(s.id) : state.selected.delete(s.id);
    renderStudents(store.db);
  });
  $('#bulk-clear').addEventListener('click', () => {
    state.selected.clear();
    renderStudents(store.db);
  });
  $('#bulk-export').addEventListener('click', () => {
    const rows = store.db.students.filter((s) => state.selected.has(s.id));
    download(`veritas-selected-${fmt.today()}.csv`, exportCsv(store.db, rows), 'text/csv');
  });
  $('#bulk-delete').addEventListener('click', async () => {
    const ids = new Set(state.selected);
    if (!(await confirmDialog({ title: `Delete ${ids.size} students?`, message: 'Their results will be removed. You can undo this for a few seconds.', confirmLabel: `Delete ${ids.size} students`, danger: true }))) return;
    state.selected.clear();
    deleteWithUndo(ids, `Deleted ${ids.size} students`);
  });

  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-table-toggle]')) {
    btn.addEventListener('click', () => {
      const key = btn.dataset.tableToggle as keyof typeof chartTables;
      chartTables[key] = !chartTables[key];
      btn.setAttribute('aria-pressed', String(chartTables[key]));
      btn.textContent = chartTables[key] ? 'Chart' : 'Table';
      const target = $(key === 'dist' ? '#chart-dist' : '#chart-subj');
      target.replaceChildren();
      renderCharts(store.db);
    });
  }

  $('#save-status').addEventListener('click', () => store.retrySync());

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
    const typing = e.target instanceof HTMLElement && (e.target.matches('input, textarea, select') || e.target.isContentEditable);
    if (typing) {
      if (e.key === 'Escape' && e.target === $('#search')) {
        resetFilters();
        (e.target as HTMLElement).blur();
      }
      return;
    }
    if (e.key === '/') {
      e.preventDefault();
      ($('#search') as HTMLInputElement).focus();
    } else if (e.key === 'n' || e.key === 'N') {
      e.preventDefault();
      openStudentForm();
    }
  });

  window.addEventListener('afterprint', () => $('#print-root').replaceChildren());
}

function boot(): void {
  store.init();
  wire();
  store.subscribe((db, kind) => render(db, kind));
  store.onStatus(renderSaveStatus);
  setInterval(renderSaveStatus, 15_000);
  render(store.db, 'load');

  if (store.loadSource === 'migrated') {
    toast(`Upgraded ${store.db.students.length} students from the previous version. Your old data was left untouched.`, { tone: 'success', duration: 8000 });
  }
}

boot();
