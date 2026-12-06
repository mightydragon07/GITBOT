import { letterFor, standing, studentAverage, subjectName } from '../grading';
import { rankOf } from '../stats';
import { store } from '../store';
import type { Student } from '../types';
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

function scoreBar(score: number, passMark: number): HTMLElement {
  return h(
    'div',
    { class: 'score-bar', role: 'img', 'aria-label': `${fmt.score(score)} percent; pass mark ${passMark} percent` },
    h('div', { class: `score-bar__fill ${score >= passMark ? '' : 'is-below'}`, style: { '--value': `${score}%` } }),
    h('div', { class: 'score-bar__mark', style: { '--value': `${passMark}%` } }),
  );
}

export function printReport(student: Student): void {
  const { settings } = store.db;
  const avg = studentAverage(student);
  const rank = rankOf(store.db, student.id);
  const root = document.getElementById('print-root')!;
  root.replaceChildren(
    h(
      'article',
      { class: 'report' },
      h('header', { class: 'report__head' }, h('div', null, h('p', { class: 'report__eyebrow' }, 'The Veritas Engine · Student report'), h('h1', null, student.name), h('p', null, `Student ID ${student.code}`)), h('p', null, `Issued ${fmt.date(new Date().toISOString())}`)),
      h(
        'table',
        null,
        h('thead', null, h('tr', null, h('th', null, 'Subject'), h('th', null, 'Score'), h('th', null, 'Grade'), h('th', null, 'Result'))),
        h(
          'tbody',
          null,
          ...[...student.results]
            .sort((a, b) => subjectName(settings.subjects, a.subjectId).localeCompare(subjectName(settings.subjects, b.subjectId)))
            .map((r) => h('tr', null, h('td', null, subjectName(settings.subjects, r.subjectId)), h('td', null, fmt.pct(r.score)), h('td', null, letterFor(r.score, settings.bands)), h('td', null, r.score >= settings.passMark ? 'Pass' : 'Below pass'))),
        ),
        h('tfoot', null, h('tr', null, h('th', null, 'Average'), h('th', null, fmt.pct(avg)), h('th', null, avg === null ? '—' : letterFor(avg, settings.bands)), h('th', null, rank ? `Rank ${rank.rank} of ${rank.of}` : ''))),
      ),
      h('p', { class: 'report__foot' }, `Pass mark ${settings.passMark}%. Grades: ${settings.bands.map((b) => `${b.letter} ≥ ${b.min}`).join(', ')}.`),
    ),
  );
  window.print();
}

export function openStudentDetail(studentId: string): void {
  const student = store.db.students.find((s) => s.id === studentId);
  if (!student) return;
  const { settings } = store.db;
  const avg = studentAverage(student);
  const rank = rankOf(store.db, student.id);
  const results = [...student.results].sort((a, b) => b.score - a.score);

  const body = h(
    'div',
    { class: 'detail' },
    h(
      'dl',
      { class: 'detail__summary' },
      h('div', null, h('dt', null, 'Average'), h('dd', { class: 'num-lg' }, fmt.pct(avg))),
      h('div', null, h('dt', null, 'Grade'), h('dd', { class: 'num-lg' }, avg === null ? '—' : letterFor(avg, settings.bands))),
      h('div', null, h('dt', null, 'Class rank'), h('dd', { class: 'num-lg' }, rank ? `${rank.rank}` : '—', rank ? h('small', { class: 'muted' }, ` of ${rank.of}`) : null)),
    ),
    standingBadge(avg, settings.passMark),
    h('h3', { class: 'detail__heading' }, 'Results'),
    results.length
      ? h(
          'ul',
          { class: 'detail__results' },
          ...results.map((r) =>
            h(
              'li',
              { class: 'detail__result' },
              h('div', { class: 'detail__result-head' }, h('span', null, subjectName(settings.subjects, r.subjectId)), h('span', { class: 'num' }, fmt.pct(r.score), h('span', { class: 'grade-chip' }, letterFor(r.score, settings.bands)))),
              scoreBar(r.score, settings.passMark),
              h('small', { class: 'muted' }, `Updated ${fmt.date(r.updatedAt)}`),
            ),
          ),
        )
      : h('p', { class: 'muted' }, 'No results recorded yet.'),
    h('p', { class: 'muted detail__meta' }, `Added ${fmt.date(student.createdAt)} · Last changed ${fmt.date(student.updatedAt)}`),
  );

  const del = h('button', { type: 'button', class: 'btn btn--danger-ghost' }, icon('trash', 14), 'Delete');
  const print = h('button', { type: 'button', class: 'btn btn--secondary', disabled: results.length === 0 }, icon('printer', 14), 'Print report');
  const edit = h('button', { type: 'button', class: 'btn btn--primary' }, icon('pencil', 14), 'Edit');

  const dlg = openDialog({ title: student.name, description: `Student ID ${student.code}`, variant: 'sheet', body, footer: [del, h('span', { class: 'spacer' }), print, edit] });

  edit.addEventListener('click', () => {
    void dlg.close().then(() => openStudentForm(student, (saved) => openStudentDetail(saved.id)));
  });
  print.addEventListener('click', () => printReport(student));
  del.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: `Delete ${student.name}?`, message: 'Their results will be removed. You can undo this for a few seconds.', confirmLabel: 'Delete student', danger: true }))) return;
    const undo = store.deleteStudents(new Set([student.id]));
    void dlg.close();
    toast(`Deleted ${student.name}`, { action: { label: 'Undo', run: undo } });
  });
}
