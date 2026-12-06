import { letterFor, scopeScore, termName } from '../grading';
import { studentTrend } from '../stats';
import { store } from '../store';
import type { Scope, Student } from '../types';
import { avatar, sparkline } from './avatar';
import { openDialog } from './dialog';
import { fmt, h } from './dom';
import { subjectRows } from './studentDetail';

/**
 * Side-by-side comparison of two students. Two series → two fixed categorical colours
 * (slot 1 and slot 2) with a legend; values are always printed as text beside the bars.
 */
export function openCompare(a: Student, b: Student, scope: Scope): void {
  const db = store.db;
  const { settings } = db;
  const termScope = { termId: scope.termId, subjectId: null };
  const pair = [a, b] as const;
  const avgs = pair.map((s) => scopeScore(s, termScope, settings.subjects));
  const rowsA = new Map(subjectRows(db, a, scope.termId).map((r) => [r.subjectId, r.score]));
  const rowsB = new Map(subjectRows(db, b, scope.termId).map((r) => [r.subjectId, r.score]));
  const subjects = settings.subjects.filter((s) => rowsA.has(s.id) || rowsB.has(s.id));

  const head = h(
    'div',
    { class: 'compare__head' },
    ...pair.map((s, i) =>
      h(
        'div',
        { class: `compare__who compare__who--${i + 1}` },
        avatar(s.name, s.id, 'md'),
        h('div', null, h('strong', null, s.name), h('div', { class: 'muted' }, s.code + (s.group ? ` · ${s.group}` : ''))),
        h('div', { class: 'compare__avg' }, h('span', { class: 'num-lg' }, fmt.pct(avgs[i]!)), h('span', { class: 'grade-chip' }, avgs[i] === null ? '—' : letterFor(avgs[i]!, settings.bands))),
        settings.terms.length > 1 ? sparkline(studentTrend(db, s).map((t) => t.score), `${s.name} by term`, { width: 120, height: 32, refLine: settings.passMark }) : null,
      ),
    ),
  );

  const legend = h(
    'div',
    { class: 'legend', 'aria-hidden': 'true' },
    ...pair.map((s, i) => h('span', { class: 'legend__item' }, h('span', { class: `legend__swatch legend__swatch--${i + 1}` }), s.name)),
  );

  const table = subjects.length
    ? h(
        'div',
        { class: 'compare__rows', role: 'table', 'aria-label': `Scores by subject, ${termName(settings, scope.termId)}` },
        ...subjects.map((subject) => {
          const sa = rowsA.get(subject.id) ?? null;
          const sb = rowsB.get(subject.id) ?? null;
          const diff = sa !== null && sb !== null ? Math.round((sa - sb) * 10) / 10 : null;
          const bar = (v: number | null, n: 1 | 2) =>
            h('div', { class: 'compare__bar-row' }, h('div', { class: 'compare__track' }, v === null ? null : h('div', { class: `compare__bar compare__bar--${n}`, style: { '--w': `${v}%` } })), h('span', { class: 'num compare__val' }, fmt.pct(v)));
          return h(
            'div',
            { class: 'compare__row', role: 'row' },
            h('span', { class: 'compare__subject', role: 'rowheader' }, subject.name),
            h('div', { class: 'compare__bars', role: 'cell' }, bar(sa, 1), bar(sb, 2)),
            h('span', { class: `num compare__diff ${diff === null ? 'muted' : diff > 0 ? 'is-pos' : diff < 0 ? 'is-neg' : ''}`, role: 'cell', title: `${a.name} minus ${b.name}` }, diff === null ? '—' : `${diff > 0 ? '+' : ''}${fmt.score(diff)}`),
          );
        }),
      )
    : h('p', { class: 'muted' }, 'Neither student has results in this term.');

  openDialog({
    title: 'Compare students',
    description: termName(settings, scope.termId),
    size: 'lg',
    body: h('div', { class: 'compare' }, head, h('div', { class: 'compare__legend-row' }, h('h3', { class: 'detail__heading' }, 'By subject'), legend), table, h('p', { class: 'muted compare__note' }, `Difference = ${a.name} − ${b.name}.`)),
  });
}
