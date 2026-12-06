import { parseScore } from '../grading';
import { store } from '../store';
import type { Student } from '../types';
import { confirmDialog, openDialog } from './dialog';
import { h } from './dom';
import { icon } from './icons';
import { DURATION, EASE_OUT, reducedMotion } from './motion';
import { toast } from './toast';

function field(label: string, input: HTMLElement, hint?: string): { wrap: HTMLElement; error: HTMLElement } {
  const error = h('p', { class: 'field__error', id: `${input.id}-err` });
  input.setAttribute('aria-describedby', `${input.id}-err`);
  const wrap = h('div', { class: 'field' }, h('label', { class: 'field__label', for: input.id }, label), input, hint ? h('p', { class: 'field__hint' }, hint) : null, error);
  return { wrap, error };
}

function setError(input: HTMLElement, error: HTMLElement, message: string): void {
  error.textContent = message;
  input.toggleAttribute('aria-invalid', message !== '');
}

export function openStudentForm(student?: Student, onSaved?: (s: Student) => void): void {
  const { subjects } = store.db.settings;
  const editing = Boolean(student);

  const nameInput = h('input', { id: 'sf-name', class: 'input', type: 'text', autocomplete: 'off', value: student?.name ?? '', required: true, maxlength: 120 });
  const codeInput = h('input', { id: 'sf-code', class: 'input', type: 'text', autocomplete: 'off', value: student?.code ?? '', required: true, maxlength: 40, spellcheck: false });
  const name = field('Full name', nameInput);
  const code = field('Student ID', codeInput, 'Must be unique, e.g. 2026-0142');

  const rowsEl = h('div', { class: 'result-rows' });
  const resultsError = h('p', { class: 'field__error' });
  const addRowBtn = h('button', { type: 'button', class: 'btn btn--ghost btn--sm' }, icon('plus', 14), 'Add subject');

  const usedSubjects = () => [...rowsEl.querySelectorAll<HTMLSelectElement>('select')].map((s) => s.value);

  function syncOptions(): void {
    const used = usedSubjects();
    for (const select of rowsEl.querySelectorAll<HTMLSelectElement>('select')) {
      for (const opt of select.options) opt.disabled = opt.value !== select.value && used.includes(opt.value);
    }
    addRowBtn.disabled = used.length >= subjects.length;
    rowsEl.classList.toggle('is-empty', used.length === 0);
  }

  function addRow(subjectId?: string, score?: number, animate = false): void {
    const firstFree = subjects.find((s) => !usedSubjects().includes(s.id));
    const chosen = subjectId ?? firstFree?.id;
    if (!chosen) return;
    const n = rowsEl.children.length;
    const select = h('select', { class: 'input', 'aria-label': `Subject ${n + 1}` }, ...subjects.map((s) => h('option', { value: s.id, selected: s.id === chosen }, s.name)));
    const scoreInput = h('input', { class: 'input input--score', type: 'number', inputmode: 'decimal', min: '0', max: '100', step: '0.1', placeholder: '0–100', 'aria-label': `Score ${n + 1}`, value: score !== undefined ? String(score) : '' });
    const row = h(
      'div',
      { class: 'result-row' },
      select,
      h('div', { class: 'input-suffix' }, scoreInput, h('span', null, '%')),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Remove subject', onclick: () => removeRow(row) }, icon('trash', 16)),
    );
    select.addEventListener('change', syncOptions);
    rowsEl.append(row);
    syncOptions();
    if (animate) {
      if (!reducedMotion()) row.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: DURATION.base, easing: EASE_OUT });
      scoreInput.focus();
    }
  }

  function removeRow(row: HTMLElement): void {
    const done = () => {
      row.remove();
      syncOptions();
    };
    if (reducedMotion()) return done();
    row.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateX(8px)' }], { duration: DURATION.fast, easing: 'ease-in', fill: 'forwards' }).finished.then(done);
  }

  addRowBtn.addEventListener('click', () => addRow(undefined, undefined, true));
  // Clear a field's error as soon as the user edits it.
  nameInput.addEventListener('input', () => setError(nameInput, name.error, ''));
  codeInput.addEventListener('input', () => setError(codeInput, code.error, ''));
  rowsEl.addEventListener('input', (e) => {
    (e.target as HTMLElement).removeAttribute('aria-invalid');
    if (!rowsEl.querySelector('[aria-invalid]')) resultsError.textContent = '';
  });
  for (const r of student?.results ?? []) addRow(r.subjectId, r.score);
  if (!student) addRow();
  syncOptions();

  const form = h(
    'form',
    { class: 'form', novalidate: true, id: 'student-form' },
    h('div', { class: 'form__grid' }, name.wrap, code.wrap),
    h('fieldset', { class: 'fieldset' }, h('legend', { class: 'field__label' }, 'Results'), rowsEl, h('p', { class: 'result-rows__empty muted' }, 'No subjects yet.'), resultsError, addRowBtn),
  );

  const snapshot = () => JSON.stringify([nameInput.value, codeInput.value, [...rowsEl.querySelectorAll('select, input')].map((i) => (i as HTMLInputElement).value)]);
  const initial = snapshot();
  let saved = false;

  const submit = h('button', { type: 'submit', form: 'student-form', class: 'btn btn--primary' }, editing ? 'Save changes' : 'Add student');
  const cancel = h('button', { type: 'button', class: 'btn btn--secondary' }, 'Cancel');

  const dlg = openDialog({
    title: editing ? `Edit ${student!.name}` : 'Add student',
    size: 'md',
    body: form,
    footer: [cancel, submit],
    beforeClose: async () =>
      saved || snapshot() === initial || (await confirmDialog({ title: 'Discard changes?', message: 'Your edits to this student have not been saved.', confirmLabel: 'Discard', danger: true })),
  });
  cancel.addEventListener('click', () => dlg.el.dispatchEvent(new Event('cancel', { cancelable: true })));
  nameInput.focus();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    let firstInvalid: HTMLElement | null = null;
    const flag = (input: HTMLElement, error: HTMLElement, msg: string) => {
      setError(input, error, msg);
      if (msg && !firstInvalid) firstInvalid = input;
    };

    const nameVal = nameInput.value.trim();
    flag(nameInput, name.error, nameVal.length < 2 ? 'Enter at least 2 characters.' : '');

    const codeVal = codeInput.value.trim();
    const clash = store.findByCode(codeVal);
    flag(codeInput, code.error, !codeVal ? 'Enter a student ID.' : clash && clash.id !== student?.id ? `ID already used by ${clash.name}.` : '');

    const results: { subjectId: string; score: number }[] = [];
    resultsError.textContent = '';
    for (const row of rowsEl.children) {
      const select = row.querySelector('select')!;
      const input = row.querySelector('input')!;
      const score = parseScore(input.value);
      input.toggleAttribute('aria-invalid', score === null);
      if (score === null) {
        resultsError.textContent = 'Each score must be a number from 0 to 100.';
        firstInvalid ??= input;
      } else results.push({ subjectId: select.value, score });
    }

    if (firstInvalid) {
      (firstInvalid as HTMLElement).focus();
      return;
    }

    const savedStudent = store.saveStudent({ id: student?.id, code: codeVal, name: nameVal, results });
    saved = true;
    void dlg.close();
    toast(editing ? `Saved changes to ${nameVal}` : `Added ${nameVal}`, { tone: 'success' });
    onSaved?.(savedStudent);
  });
}
