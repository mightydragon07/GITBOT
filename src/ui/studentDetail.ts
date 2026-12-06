import { latestTermId, letterFor, resultsInTerm, scopeScore, standing, subjectName, termName } from '../grading';
import { rankOf, studentTrend } from '../stats';
import { store } from '../store';
import type { Database, Result, Scope, Student } from '../types';
import { avatar, sparkline } from './avatar';
import { confirmDialog, openDialog } from './dialog';
import { fmt, h } from './dom';
import { icon } from './icons';
import { openStudentForm } from './studentForm';
import { toast } from './toast';

export function standingBadge(score: number | null, passMark: number): HTMLElement {
  const s = standing(score, passMark);
  const label = s === 'passing' ? 'Passing' : s === 'failing' ? 'Below pass' : 'No results';
  return h('span', { class: `badge badge--${s}` }, h('span', { class: 'badge__dot', 'aria-hidden': 'true' }), label);
}

export function scoreBar(score: number, passMark: number): HTMLElement {
  return h(
    'div',
    { class: 'score-bar', role: 'img', 'aria-label': `${fmt.score(score)} percent; pass mark ${passMark} percent` },
    h('div', { class: `score-bar__fill ${score >= passMark ? '' : 'is-below'}`, style: { '--value': `${score}%` } }),
    h('div', { class: 'score-bar__mark', style: { '--value': `${passMark}%` } }),
  );
}

/** Per-subject rows for a term (or each subject's average across terms for 'all'). */
export function subjectRows(db: Database, student: Student, termId: string | 'all'): { subjectId: string; name: string; score: number; updatedAt: string }[] {
  const bySubject = new Map<string, Result[]>();
  for (const r of resultsInTerm(student, termId)) bySubject.set(r.subjectId, [...(bySubject.get(r.subjectId) ?? []), r]);
  return [...bySubject].map(([subjectId, rs]) => ({
    subjectId,
    name: subjectName(db.settings.subjects, subjectId),
    score: Math.round((rs.reduce((a, r) => a + r.score, 0) / rs.length) * 10) / 10,
    updatedAt: rs.map((r) => r.updatedAt).sort().at(-1)!,
  }));
}

function reportFor(db: Database, student: Student, scope: Scope): HTMLElement {
  const { settings } = db;
  const termScope = { ...scope, subjectId: null, group: null };
  const avg = scopeScore(student, termScope, settings.subjects);
  const rank = rankOf(db, student.id, { ...termScope, group: student.group || null });
  const rows = subjectRows(db, student, scope.termId).sort((a, b) => a.name.localeCompare(b.name));
  const trend = studentTrend(db, student).filter((t) => t.score !== null);
  const weighted = settings.subjects.some((s) => s.weight !== 1);
  return h(
    'article',
    { class: 'report' },
    h(
      'header',
      { class: 'report__head' },
      h('div', null, h('p', { class: 'report__eyebrow' }, `The Veritas Engine · Student report · ${termName(settings, scope.termId)}`), h('h1', null, student.name), h('p', null, `Student ID ${student.code}${student.group ? ` · Class ${student.group}` : ''}`)),
      h('p', null, `Issued ${fmt.date(new Date().toISOString())}`),
    ),
    h(
      'table',
      null,
      h('thead', null, h('tr', null, h('th', null, 'Subject'), h('th', null, 'Score'), h('th', null, 'Grade'), h('th', null, 'Result'))),
      h('tbody', null, ...rows.map((r) => h('tr', null, h('td', null, r.name), h('td', null, fmt.pct(r.score)), h('td', null, letterFor(r.score, settings.bands)), h('td', null, r.score >= settings.passMark ? 'Pass' : 'Below pass')))),
      h('tfoot', null, h('tr', null, h('th', null, weighted ? 'Weighted average' : 'Average'), h('th', null, fmt.pct(avg)), h('th', null, avg === null ? '—' : letterFor(avg, settings.bands)), h('th', null, rank ? `Rank ${rank.rank} of ${rank.of}${student.group ? ` in ${student.group}` : ''}` : ''))),
    ),
    trend.length > 1 ? h('p', { class: 'report__trend' }, `Progress: ${trend.map((t) => `${t.name} ${fmt.pct(t.score)}`).join(' → ')}`) : null,
    h('p', { class: 'report__foot' }, `Pass mark ${settings.passMark}%. Grades: ${settings.bands.map((b) => `${b.letter} ≥ ${b.min}`).join(', ')}.`),
  );
}

/** Prints one report per student, each on its own page. */
export function printReports(students: Student[], scope: Scope): void {
  if (students.length === 0) return;
  document.getElementById('print-root')!.replaceChildren(...students.map((s) => reportFor(store.db, s, scope)));
  window.print();
}

export function openStudentDetail(studentId: string, scope: Scope): void {
  const db = store.db;
  const student = db.students.find((s) => s.id === studentId);
  if (!student) return;
  const { settings } = db;
  const termScope: Scope = { termId: scope.termId, subjectId: null, group: null };
  const avg = scopeScore(student, termScope, settings.subjects);
  const rank = rankOf(db, student.id, termScope);
  const rows = subjectRows(db, student, scope.termId).sort((a, b) => b.score - a.score);
  const trend = studentTrend(db, student);
  const termLabel = termName(settings, scope.termId);

  const progress =
    settings.terms.length > 1
      ? h(
          'section',
          { class: 'detail__progress' },
          h('h3', { class: 'detail__heading' }, 'Progress by term'),
          h(
            'div',
            { class: 'detail__trend' },
            sparkline(trend.map((t) => t.score), `Average by term: ${trend.map((t) => `${t.name} ${fmt.pct(t.score)}`).join(', ')}`, { width: 160, height: 44, refLine: settings.passMark }),
            h('ol', { class: 'detail__terms' }, ...trend.map((t) => h('li', null, h('span', { class: 'muted' }, t.name), h('strong', { class: 'num' }, fmt.pct(t.score))))),
          ),
        )
      : null;

  const body = h(
    'div',
    { class: 'detail' },
    h('div', { class: 'detail__who' }, avatar(student.name, student.id, 'lg'), h('div', null, standingBadge(avg, settings.passMark), student.group ? h('span', { class: 'chip' }, `Class ${student.group}`) : null)),
    h(
      'dl',
      { class: 'detail__summary' },
      h('div', null, h('dt', null, settings.subjects.some((s) => s.weight !== 1) ? 'Weighted avg' : 'Average'), h('dd', { class: 'num-lg' }, fmt.pct(avg))),
      h('div', null, h('dt', null, 'Grade'), h('dd', { class: 'num-lg' }, avg === null ? '—' : letterFor(avg, settings.bands))),
      h('div', null, h('dt', null, 'Class rank'), h('dd', { class: 'num-lg' }, rank ? `${rank.rank}` : '—', rank ? h('small', { class: 'muted' }, ` of ${rank.of}`) : null)),
    ),
    progress,
    h('h3', { class: 'detail__heading' }, `Results · ${termLabel}`),
    rows.length
      ? h(
          'ul',
          { class: 'detail__results' },
          ...rows.map((r) =>
            h(
              'li',
              { class: 'detail__result' },
              h('div', { class: 'detail__result-head' }, h('span', null, r.name), h('span', { class: 'num' }, fmt.pct(r.score), h('span', { class: 'grade-chip' }, letterFor(r.score, settings.bands)))),
              scoreBar(r.score, settings.passMark),
              h('small', { class: 'muted' }, scope.termId === 'all' ? 'Average across terms' : `Updated ${fmt.date(r.updatedAt)}`),
            ),
          ),
        )
      : h('p', { class: 'muted' }, `No results recorded for ${termLabel}.`),
    h('p', { class: 'muted detail__meta' }, `Added ${fmt.date(student.createdAt)} · Last changed ${fmt.date(student.updatedAt)}`),
  );

  const del = h('button', { type: 'button', class: 'btn btn--danger-ghost' }, icon('trash', 14), 'Delete');
  const print = h('button', { type: 'button', class: 'btn btn--secondary', disabled: rows.length === 0 }, icon('printer', 14), 'Print report');
  const edit = h('button', { type: 'button', class: 'btn btn--primary' }, icon('pencil', 14), 'Edit');

  const dlg = openDialog({ title: student.name, description: `Student ID ${student.code}`, variant: 'sheet', body, footer: [del, h('span', { class: 'spacer' }), print, edit] });

  const editTerm = scope.termId === 'all' ? latestTermId(settings) : scope.termId;
  edit.addEventListener('click', () => {
    void dlg.close().then(() => openStudentForm(student, editTerm, (saved) => openStudentDetail(saved.id, scope)));
  });
  print.addEventListener('click', () => printReports([student], scope));
  del.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: `Delete ${student.name}?`, message: 'All their results in every term will be removed. You can undo this for a few seconds.', confirmLabel: 'Delete student', danger: true }))) return;
    const undo = store.deleteStudents(new Set([student.id]));
    void dlg.close();
    toast(`Deleted ${student.name}`, { action: { label: 'Undo', run: undo } });
  });
}
