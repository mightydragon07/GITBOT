import '@fontsource-variable/inter';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/layout.css';
import './styles/features.css';
import './styles/print.css';

import { exportCsv } from './csv';
import { groupsOf, latestTermId, subjectName, termName } from './grading';
import { COLUMN_LABELS, OPTIONAL_COLUMNS, prefs, savePrefs, type OptionalColumn } from './prefs';
import { withSampleData } from './sample';
import { atRisk, distribution, subjectStats, summarize, termTrend, type RiskEntry } from './stats';
import { store, type ChangeKind } from './store';
import type { Database, Scope, ThemePreference } from './types';
import { openActivity } from './ui/activity';
import { avatar, sparkline } from './ui/avatar';
import { renderDistribution, renderSubjectChart, renderTrend } from './ui/charts';
import { openCompare } from './ui/compare';
import { confirmDialog } from './ui/dialog';
import { $, download, fmt, h } from './ui/dom';
import { icon } from './ui/icons';
import { openImport } from './ui/importDialog';
import { tweenNumber } from './ui/motion';
import { openPalette, type Command } from './ui/palette';
import { backup, openSettings } from './ui/settings';
import { openStudentDetail, printReports } from './ui/studentDetail';
import { openStudentForm } from './ui/studentForm';
import { canEditInline, renderTable, visibleStudents, type SortKey, type TableHandlers, type TableState } from './ui/table';
import { toast } from './ui/toast';
import { startTour } from './ui/tour';

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const RISK_PREVIEW = 6;

const state: TableState = {
  scope: { termId: 'all', subjectId: null, group: null },
  query: '',
  standing: 'all',
  sort: { key: 'name', dir: 1 },
  page: 0,
  selected: new Set(),
  editNext: null,
};
const chartTables = { dist: false, subj: false, trend: false };
let riskExpanded = false;

/** Keeps the scope valid when terms, subjects or classes change. */
function normalizeScope(db: Database): void {
  const s = state.scope;
  const { terms, subjects } = db.settings;
  if (s.termId !== 'all' && !terms.some((t) => t.id === s.termId)) s.termId = latestTermId(db.settings);
  if (s.subjectId && !subjects.some((x) => x.id === s.subjectId)) s.subjectId = null;
  if (s.group !== null && !groupsOf(db).includes(s.group)) s.group = null;
}

function setScope(patch: Partial<Scope>): void {
  Object.assign(state.scope, patch);
  state.page = 0;
  savePrefs({ scope: { ...state.scope } });
  render(store.db, 'view');
}

const editTerm = () => (state.scope.termId === 'all' ? latestTermId(store.db.settings) : state.scope.termId);
const newStudent = () => openStudentForm(undefined, editTerm(), undefined, { group: state.scope.group ?? undefined });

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

function toggleTheme(): void {
  const current = document.documentElement.dataset.theme ?? (darkQuery.matches ? 'dark' : 'light');
  store.updateSettings({ ...store.db.settings, theme: current === 'dark' ? 'light' : 'dark' }, null);
}

// ---------- Rendering ----------

const handlers: TableHandlers = {
  open: (id) => openStudentDetail(id, { ...state.scope }),
  edit: (id) => {
    const s = store.db.students.find((x) => x.id === id);
    if (s) openStudentForm(s, editTerm());
  },
  remove: async (id) => {
    const s = store.db.students.find((x) => x.id === id);
    if (!s) return;
    if (!(await confirmDialog({ title: `Delete ${s.name}?`, message: 'All their results in every term will be removed. You can undo this for a few seconds.', confirmLabel: 'Delete student', danger: true }))) return;
    deleteWithUndo(new Set([id]), `Deleted ${s.name}`);
  },
  setScore: (studentId, score) => store.setScore(studentId, state.scope.subjectId!, state.scope.termId, score),
  changed: () => renderStudents(store.db),
};

let pendingRemoval: Set<string> | undefined;

function deleteWithUndo(ids: Set<string>, message: string): void {
  pendingRemoval = ids;
  const undo = store.deleteStudents(ids);
  toast(message, { action: { label: 'Undo', run: undo } });
}

function scopeLabel(db: Database): string {
  const s = state.scope;
  return [termName(db.settings, s.termId), s.group ? `Class ${s.group}` : null, s.subjectId ? subjectName(db.settings.subjects, s.subjectId) : null].filter(Boolean).join(' · ');
}

function renderScope(db: Database): void {
  const s = state.scope;
  const groups = groupsOf(db);
  ($('#scope-term') as HTMLSelectElement).replaceChildren(
    ...db.settings.terms.map((t) => h('option', { value: t.id, selected: t.id === s.termId }, t.name)),
    h('option', { value: 'all', selected: s.termId === 'all' }, 'All terms'),
  );
  const groupSelect = $('#scope-group') as HTMLSelectElement;
  groupSelect.replaceChildren(h('option', { value: '', selected: s.group === null }, 'All classes'), ...groups.map((g) => h('option', { value: g, selected: g === s.group }, g)));
  groupSelect.closest('label')!.hidden = groups.length === 0;
  ($('#scope-subject') as HTMLSelectElement).replaceChildren(
    h('option', { value: '', selected: s.subjectId === null }, 'All subjects'),
    ...db.settings.subjects.map((x) => h('option', { value: x.id, selected: x.id === s.subjectId }, x.name)),
  );
}

function renderSpark(el: HTMLElement, values: (number | null)[], label: string, ref?: number): void {
  const known = values.filter((v) => v !== null).length;
  el.replaceChildren(known >= 2 ? sparkline(values, label, { width: 84, height: 26, refLine: ref }) : '');
}

function renderTiles(db: Database): void {
  const sum = summarize(db, state.scope);
  const subjectScoped = state.scope.subjectId !== null;
  const subject = subjectScoped ? subjectName(db.settings.subjects, state.scope.subjectId!) : '';

  tweenNumber($('#t-students'), subjectScoped ? sum.graded : sum.students, (n) => String(Math.round(n ?? 0)));
  $('#t-students-sub').textContent = subjectScoped
    ? `with ${subject} results`
    : sum.students === sum.graded
      ? 'all with results'
      : `${sum.graded} with results${state.scope.termId !== 'all' ? ' this term' : ''}`;

  const weighted = !subjectScoped && db.settings.subjects.some((s) => s.weight !== 1);
  $('#t-mean-label').textContent = subjectScoped ? `${subject} average` : weighted ? 'Weighted average' : 'Class average';
  tweenNumber($('#t-mean'), sum.mean, fmt.pct);
  $('#t-mean-sub').textContent = sum.mean === null ? 'No results yet' : `Median ${fmt.pct(sum.median)} · SD ${fmt.score(sum.stdDev)}`;

  tweenNumber($('#t-pass'), sum.passRate, fmt.pct);
  $('#t-pass-meter').style.setProperty('--value', `${sum.passRate ?? 0}%`);
  $('#t-pass-sub').textContent = sum.passRate === null ? `Pass mark ${db.settings.passMark}%` : `${Math.round(((sum.passRate ?? 0) / 100) * sum.graded)} of ${sum.graded} at or above ${db.settings.passMark}%`;

  const trend = termTrend(db, state.scope);
  renderSpark($('#t-mean-spark'), trend.map((p) => p.mean), `Average by term: ${trend.map((p) => `${p.name} ${fmt.pct(p.mean)}`).join(', ')}`, db.settings.passMark);
  renderSpark($('#t-pass-spark'), trend.map((p) => p.passRate), `Pass rate by term: ${trend.map((p) => `${p.name} ${fmt.pct(p.passRate)}`).join(', ')}`);

  const top = $('#t-top');
  const next = sum.top?.name ?? '—';
  if (top.textContent !== next) {
    top.textContent = next;
    top.animate?.([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }
  top.title = next;
  $('#t-top-sub').textContent = sum.top ? `${fmt.pct(sum.top.score)} ${subjectScoped ? 'in ' + subject : 'average'}` : '';
}

function riskReasons(e: RiskEntry, passMark: number): HTMLElement[] {
  return e.reasons.map((r) =>
    r === 'below'
      ? h('span', { class: 'badge badge--failing' }, h('span', { class: 'badge__dot', 'aria-hidden': 'true' }), 'Below pass')
      : r === 'borderline'
        ? h('span', { class: 'badge badge--warn' }, icon('flag', 11), `Within 5 of ${passMark}%`)
        : h('span', { class: 'badge badge--warn' }, icon('trendDown', 11), `Down ${fmt.score(Math.abs(e.change ?? 0))} pts`),
  );
}

function renderRisk(db: Database): void {
  const entries = atRisk(db, state.scope);
  const list = $('#risk-list');
  const count = $('#risk-count');
  count.hidden = entries.length === 0;
  count.textContent = String(entries.length);
  const prevTerm = state.scope.termId !== 'all' && db.settings.terms.findIndex((t) => t.id === state.scope.termId) > 0;
  $('#risk-sub').textContent = `Below ${db.settings.passMark}%, within 5 points of it${prevTerm ? ', or down 10+ since last term' : ''}`;

  if (summarize(db, state.scope).graded === 0) {
    list.replaceChildren(h('p', { class: 'risk-empty muted' }, 'Appears once results are recorded.'));
    return;
  }
  if (entries.length === 0) {
    list.replaceChildren(h('div', { class: 'risk-empty' }, h('span', { class: 'risk-empty__icon' }, icon('check', 18)), h('p', null, 'Everyone in this view is comfortably above the pass mark.')));
    return;
  }
  const shown = riskExpanded ? entries : entries.slice(0, RISK_PREVIEW);
  list.replaceChildren(
    h(
      'ul',
      { class: 'risk-list' },
      ...shown.map((e) =>
        h(
          'li',
          null,
          h(
            'button',
            { type: 'button', class: 'risk-item', onclick: () => openStudentDetail(e.student.id, { ...state.scope }) },
            avatar(e.student.name, e.student.id),
            h('span', { class: 'risk-item__who' }, h('strong', null, e.student.name), h('span', { class: 'muted' }, e.weakest ? `Weakest: ${e.weakest.subject} ${fmt.pct(e.weakest.score)}` : e.student.code)),
            h('span', { class: 'risk-item__tags' }, ...riskReasons(e, db.settings.passMark)),
            h('span', { class: 'risk-item__score num' }, fmt.pct(e.score)),
          ),
        ),
      ),
    ),
    ...(entries.length > RISK_PREVIEW
      ? [h('button', { type: 'button', class: 'btn btn--ghost btn--sm risk-more', onclick: () => { riskExpanded = !riskExpanded; renderRisk(store.db); } }, riskExpanded ? 'Show fewer' : `Show all ${entries.length}`)]
      : []),
  );
}

function renderCharts(db: Database): void {
  const label = scopeLabel(db);
  $('#dist-sub').textContent = `Students per grade · ${label}`;
  $('#subj-sub').textContent = `Mean score · ${[termName(db.settings, state.scope.termId), state.scope.group ? `Class ${state.scope.group}` : null].filter(Boolean).join(' · ')}`;
  $('#trend-sub').textContent = `${[state.scope.group ? `Class ${state.scope.group}` : 'All classes', state.scope.subjectId ? subjectName(db.settings.subjects, state.scope.subjectId) : 'all subjects'].join(' · ')} · dashed line is the pass mark`;
  renderDistribution($('#chart-dist'), distribution(db, state.scope), label, chartTables.dist);
  renderSubjectChart($('#chart-subj'), subjectStats(db, state.scope), db.settings.passMark, chartTables.subj);
  renderTrend($('#chart-trend'), termTrend(db, state.scope), db.settings.passMark, chartTables.trend);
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
        h('button', { type: 'button', class: 'btn btn--primary', onclick: newStudent }, icon('plus', 16), 'Add student'),
        h('button', { type: 'button', class: 'btn btn--secondary', onclick: () => void openImport(editTerm()) }, icon('upload', 16), 'Import CSV'),
        h('button', { type: 'button', class: 'btn btn--ghost', id: 'load-sample', onclick: loadSample }, icon('sparkles', 16), 'Load sample data'),
      ),
    );
  } else {
    empty.replaceChildren(
      h('h3', null, 'No matching students'),
      h('p', { class: 'muted' }, 'Try a different search, standing or class.'),
      h('button', { type: 'button', class: 'btn btn--secondary', onclick: resetFilters }, 'Clear filters'),
    );
  }
}

function loadSample(): void {
  store.replace(withSampleData(store.db), { kind: 'import', message: 'Loaded sample data (24 fictional students)' });
  state.scope = { termId: latestTermId(store.db.settings), subjectId: null, group: null };
  savePrefs({ scope: { ...state.scope } });
  render(store.db, 'replace');
  toast('Loaded 24 fictional sample students across 3 terms (IDs start with DEMO-)', { tone: 'success' });
  setTimeout(() => startTour(), 600);
}

function renderBulkbar(): void {
  const bar = $('#bulkbar');
  const n = state.selected.size;
  const wasHidden = bar.hidden;
  bar.hidden = n === 0;
  $('#bulk-count').textContent = `${n} selected`;
  $('#bulk-compare').hidden = n !== 2;
  if (wasHidden && n > 0) bar.animate?.([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'ease-out' });
}

function renderStudents(db: Database, removing?: Set<string>): void {
  const editable = canEditInline(state.scope);
  $('#score-col-label').firstChild!.textContent = state.scope.subjectId ? 'Score' : db.settings.subjects.some((s) => s.weight !== 1) ? 'Weighted avg' : 'Average';
  $('#students-sub').textContent = editable
    ? `${scopeLabel(db)} · click a score to edit`
    : state.scope.subjectId
      ? `${scopeLabel(db)} · choose a single term to edit scores here`
      : scopeLabel(db);
  void renderTable(db, state, handlers, { removing }).then((all) => renderEmpty(db, all.length));
  renderBulkbar();
  ($('#btn-export') as HTMLButtonElement).disabled = db.students.length === 0;
}

function render(db: Database, kind: ChangeKind | 'view' = 'view'): void {
  normalizeScope(db);
  renderScope(db);
  if (kind !== 'students' && kind !== 'view') applyTheme(db.settings.theme);
  $('#main').classList.toggle('is-loading', store.initialSync);
  $('#main').setAttribute('aria-busy', String(store.initialSync));
  renderTiles(db);
  renderRisk(db);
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
  if (state.scope.group !== null) setScope({ group: null });
  else renderStudents(store.db);
}

// ---------- View menu (density + columns) ----------

function renderViewMenu(): void {
  const menu = $('#view-menu');
  const density = (value: 'comfortable' | 'compact', label: string) =>
    h('label', { class: 'menu__item' }, h('input', { type: 'radio', name: 'density', value, checked: prefs.density === value, onchange: () => { savePrefs({ density: value }); document.documentElement.dataset.density = value; renderStudents(store.db); } }), label);
  const column = (col: OptionalColumn) =>
    h('label', { class: 'menu__item' }, h('input', {
      type: 'checkbox',
      checked: !prefs.hidden.includes(col),
      onchange: (e: Event) => {
        const on = (e.target as HTMLInputElement).checked;
        savePrefs({ hidden: on ? prefs.hidden.filter((c) => c !== col) : [...prefs.hidden, col] });
        renderStudents(store.db);
      },
    }), COLUMN_LABELS[col]);
  menu.replaceChildren(
    h('p', { class: 'menu__label' }, 'Row density'),
    density('comfortable', 'Comfortable'),
    density('compact', 'Compact'),
    h('hr', { class: 'menu__sep' }),
    h('p', { class: 'menu__label' }, 'Columns'),
    ...OPTIONAL_COLUMNS.map(column),
  );
}

function toggleViewMenu(force?: boolean): void {
  const menu = $('#view-menu');
  const btn = $('#btn-view');
  const open = force ?? menu.hidden;
  if (open) renderViewMenu();
  menu.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
  if (open) {
    menu.animate?.([{ opacity: 0, transform: 'translateY(-4px) scale(0.98)' }, { opacity: 1, transform: 'none' }], { duration: 160, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    (menu.querySelector('input') as HTMLElement | null)?.focus();
  }
}

// ---------- Command palette ----------

function commands(): Command[] {
  const db = store.db;
  const filtered = () => visibleStudents(store.db, state);
  const cmds: Command[] = [
    { id: 'add', section: 'Actions', label: 'Add student', icon: 'plus', shortcut: 'N', run: newStudent },
    { id: 'import', section: 'Actions', label: 'Import CSV', icon: 'upload', keywords: 'upload spreadsheet', run: () => void openImport(editTerm()) },
    { id: 'export', section: 'Actions', label: 'Export CSV', hint: 'current view', icon: 'download', keywords: 'download spreadsheet', run: exportFiltered },
    { id: 'print', section: 'Actions', label: 'Print reports', hint: `${filtered().length} students in view`, icon: 'printer', keywords: 'pdf report cards', run: () => printReports(filtered(), { ...state.scope }) },
    { id: 'risk', section: 'Actions', label: 'Show students needing attention', icon: 'flag', keywords: 'at risk failing struggling', run: () => $('#risk-panel').scrollIntoView({ behavior: 'smooth', block: 'center' }) },
    { id: 'activity', section: 'Actions', label: 'View activity log', icon: 'history', keywords: 'history audit changes', run: openActivity },
    { id: 'settings', section: 'Actions', label: 'Open settings', icon: 'settings', keywords: 'pass mark grades subjects terms weights', run: openSettings },
    { id: 'theme', section: 'Actions', label: 'Toggle dark mode', icon: 'moon', keywords: 'theme light', run: toggleTheme },
    { id: 'density', section: 'Actions', label: prefs.density === 'compact' ? 'Use comfortable rows' : 'Use compact rows', icon: 'columns', keywords: 'density spacing', run: () => { const d = prefs.density === 'compact' ? 'comfortable' : 'compact'; savePrefs({ density: d }); document.documentElement.dataset.density = d; renderStudents(store.db); } },
    { id: 'backup', section: 'Actions', label: 'Download backup', icon: 'download', keywords: 'json save export all', run: backup },
    { id: 'tour', section: 'Actions', label: 'Show the tour again', icon: 'sparkles', keywords: 'help onboarding', run: () => startTour(true) },
  ];
  if (db.students.length === 0) cmds.unshift({ id: 'sample', section: 'Actions', label: 'Load sample data', icon: 'sparkles', run: loadSample });
  if (state.selected.size === 2) {
    const [a, b] = [...state.selected].map((id) => db.students.find((s) => s.id === id)!);
    cmds.unshift({ id: 'compare', section: 'Actions', label: `Compare ${a!.name} and ${b!.name}`, icon: 'compare', run: () => openCompare(a!, b!, { ...state.scope }) });
  }
  for (const t of db.settings.terms) cmds.push({ id: `term-${t.id}`, section: 'Go to', label: t.name, hint: 'Term', icon: 'calendar', keywords: 'term', run: () => setScope({ termId: t.id }) });
  cmds.push({ id: 'term-all', section: 'Go to', label: 'All terms', hint: 'Term', icon: 'calendar', keywords: 'term', run: () => setScope({ termId: 'all' }) });
  for (const g of groupsOf(db)) cmds.push({ id: `group-${g}`, section: 'Go to', label: `Class ${g}`, hint: 'Class', icon: 'users', keywords: 'class group', run: () => setScope({ group: g }) });
  if (groupsOf(db).length) cmds.push({ id: 'group-all', section: 'Go to', label: 'All classes', hint: 'Class', icon: 'users', keywords: 'class group', run: () => setScope({ group: null }) });
  for (const s of db.settings.subjects) cmds.push({ id: `subj-${s.id}`, section: 'Go to', label: s.name, hint: 'Subject', icon: 'book', keywords: 'subject', run: () => setScope({ subjectId: s.id }) });
  cmds.push({ id: 'subj-all', section: 'Go to', label: 'All subjects', hint: 'Subject', icon: 'book', keywords: 'subject', run: () => setScope({ subjectId: null }) });
  for (const s of db.students) {
    cmds.push({ id: `stu-${s.id}`, section: 'Students', label: s.name, hint: [s.code, s.group].filter(Boolean).join(' · '), icon: avatar(s.name, s.id), keywords: s.code, run: () => openStudentDetail(s.id, { ...state.scope }) });
  }
  return cmds;
}

function exportFiltered(): void {
  const rows = visibleStudents(store.db, state);
  download(`veritas-students-${fmt.today()}.csv`, exportCsv(store.db, rows), 'text/csv');
  toast(`Exported ${rows.length} student${rows.length === 1 ? '' : 's'}${rows.length < store.db.students.length ? ' (current view)' : ''}`, { tone: 'success' });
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
  const kbd = isMac ? '⌘K' : 'Ctrl K';
  $('#palette-kbd').textContent = kbd;
  $('#footer-kbd').textContent = kbd;
  $('#open-palette').querySelector('.palette-trigger__icon')!.append(icon('search', 15));
  $('#open-palette').addEventListener('click', () => openPalette(commands));
  $('#open-settings').append(icon('settings', 18));
  $('#open-settings').addEventListener('click', openSettings);
  $('#search-icon').append(icon('search', 16));
  $('#btn-add').append(icon('plus', 16), h('span', null, 'Add student'));
  $('#btn-import').append(icon('upload', 16), h('span', null, 'Import'));
  $('#btn-export').append(icon('download', 16), h('span', null, 'Export'));
  $('#btn-view').append(icon('columns', 16), h('span', null, 'View'));
  $('#year').textContent = String(new Date().getFullYear());

  $('#btn-add').addEventListener('click', newStudent);
  $('#btn-import').addEventListener('click', () => void openImport(editTerm()));
  $('#btn-export').addEventListener('click', exportFiltered);
  $('#btn-view').addEventListener('click', (e) => {
    e.stopPropagation();
    toggleViewMenu();
  });
  document.addEventListener('click', (e) => {
    if (!$('#view-menu').hidden && !(e.target as HTMLElement).closest('.view-menu-wrap')) toggleViewMenu(false);
  });
  $('#view-menu').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      toggleViewMenu(false);
      $('#btn-view').focus();
    }
  });
  $('#replay-tour').addEventListener('click', () => startTour(true));

  $('#theme-toggle').addEventListener('click', toggleTheme);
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
  $('#scope-term').addEventListener('change', (e) => setScope({ termId: (e.target as HTMLSelectElement).value }));
  $('#scope-group').addEventListener('change', (e) => setScope({ group: (e.target as HTMLSelectElement).value || null }));
  $('#scope-subject').addEventListener('change', (e) => setScope({ subjectId: (e.target as HTMLSelectElement).value || null }));

  for (const th of document.querySelectorAll<HTMLElement>('th[data-sort]')) {
    th.querySelector('button')!.addEventListener('click', () => {
      const key = th.dataset.sort as SortKey;
      state.sort = state.sort.key === key ? { key, dir: state.sort.dir === 1 ? -1 : 1 } : { key, dir: key === 'score' || key === 'subjects' ? -1 : 1 };
      renderStudents(store.db);
    });
  }

  ($('#select-all') as HTMLInputElement).addEventListener('change', (e) => {
    const on = (e.target as HTMLInputElement).checked;
    const page = visibleStudents(store.db, state).slice(state.page * prefs.pageSize, (state.page + 1) * prefs.pageSize);
    for (const s of page) on ? state.selected.add(s.id) : state.selected.delete(s.id);
    renderStudents(store.db);
  });
  const selected = () => store.db.students.filter((s) => state.selected.has(s.id));
  $('#bulk-clear').addEventListener('click', () => {
    state.selected.clear();
    renderStudents(store.db);
  });
  $('#bulk-compare').addEventListener('click', () => {
    const [a, b] = selected();
    if (a && b) openCompare(a, b, { ...state.scope });
  });
  $('#bulk-print').addEventListener('click', () => printReports(selected(), { ...state.scope }));
  $('#bulk-export').addEventListener('click', () => {
    download(`veritas-selected-${fmt.today()}.csv`, exportCsv(store.db, selected()), 'text/csv');
  });
  $('#bulk-delete').addEventListener('click', async () => {
    const ids = new Set(state.selected);
    if (!(await confirmDialog({ title: `Delete ${ids.size} students?`, message: 'All their results will be removed. You can undo this for a few seconds.', confirmLabel: `Delete ${ids.size} students`, danger: true }))) return;
    state.selected.clear();
    deleteWithUndo(ids, `Deleted ${ids.size} students`);
  });

  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-table-toggle]')) {
    btn.addEventListener('click', () => {
      const key = btn.dataset.tableToggle as keyof typeof chartTables;
      chartTables[key] = !chartTables[key];
      btn.setAttribute('aria-pressed', String(chartTables[key]));
      btn.textContent = chartTables[key] ? 'Chart' : 'Table';
      $(`#chart-${key}`).replaceChildren();
      renderCharts(store.db);
    });
  }

  // Redraw the SVG trend chart at its new width (it's drawn at actual pixel size).
  let lastWidth = 0;
  let resizeTimer = 0;
  new ResizeObserver(([entry]) => {
    const w = Math.round(entry!.contentRect.width);
    if (w === lastWidth) return;
    lastWidth = w;
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => renderTrend($('#chart-trend'), termTrend(store.db, state.scope), store.db.settings.passMark, chartTables.trend), 100);
  }).observe($('#chart-trend'));

  $('#save-status').addEventListener('click', () => store.retrySync());

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (!document.querySelector('dialog[open]')) openPalette(commands);
      return;
    }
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
      newStudent();
    }
  });

  window.addEventListener('afterprint', () => $('#print-root').replaceChildren());
}

function boot(): void {
  store.init();
  const saved = prefs.scope;
  state.scope = saved ? { termId: saved.termId, subjectId: saved.subjectId, group: saved.group } : { termId: latestTermId(store.db.settings), subjectId: null, group: null };
  document.documentElement.dataset.density = prefs.density;
  wire();
  store.subscribe((db, kind) => render(db, kind));
  store.onStatus(renderSaveStatus);
  setInterval(renderSaveStatus, 15_000);
  render(store.db, 'load');

  if (store.loadSource === 'migrated') {
    toast(`Upgraded ${store.db.students.length} students from the previous version. Your old data was left untouched.`, { tone: 'success', duration: 8000 });
  }
  if (store.db.students.length > 0) setTimeout(() => startTour(), 800);

  // Home-screen shortcut: /?action=add
  if (new URLSearchParams(location.search).get('action') === 'add') {
    history.replaceState(null, '', location.pathname);
    newStudent();
  }

  if (import.meta.env.PROD && 'serviceWorker' in navigator) registerServiceWorker();
}

/** Registers the offline service worker and offers a reload when a new version is ready. */
function registerServiceWorker(): void {
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      const offer = (worker: ServiceWorker) =>
        toast('A new version of the app is ready', { duration: 15000, action: { label: 'Reload', run: () => worker.postMessage('skip-waiting') } });
      if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
        });
      });
      let reloading = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading) return;
        reloading = true;
        location.reload();
      });
    } catch {
      /* offline support is optional */
    }
  });
}

boot();
