import { applyImport, CSV_HEADER, planImport, toCsv, type ImportPlan } from '../csv';
import { termName } from '../grading';
import { store } from '../store';
import { openDialog } from './dialog';
import { download, h, pickFile } from './dom';
import { icon } from './icons';
import { toast } from './toast';

const MAX_ERRORS_SHOWN = 50;

function downloadTemplate(): void {
  download('veritas-template.csv', toCsv([[...CSV_HEADER], ['2026-0001', 'Jane Doe', '10A', 'Term 1', 'Mathematics', 88], ['2026-0001', 'Jane Doe', '10A', 'Term 1', 'English', 74.5]]), 'text/csv');
}

/** `defaultTermId` receives rows that have no term column (or a blank term). */
export async function openImport(defaultTermId: string): Promise<void> {
  const defaultTerm = termName(store.db.settings, defaultTermId);
  const chooser = h(
    'div',
    { class: 'import-intro' },
    h('p', null, 'Import a CSV with one row per result. Columns:'),
    h('ul', { class: 'code-list' }, ...CSV_HEADER.map((c) => h('li', null, h('code', null, c)))),
    h('p', { class: 'muted' }, `Only student_id and name are required. Rows with the same student_id are combined. New subjects and terms are added automatically; rows without a term go into ${defaultTerm}. Header names like "ID", "Course", "Grade" or "Group" are also recognised.`),
    h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: downloadTemplate }, icon('download', 14), 'Download template'),
  );
  const choose = h('button', { type: 'button', class: 'btn btn--primary' }, icon('upload', 14), 'Choose CSV file…');
  const dlg = openDialog({ title: 'Import students', size: 'md', body: chooser, footer: [choose] });

  choose.addEventListener('click', async () => {
    const file = await pickFile('.csv,text/csv');
    if (!file) return;
    const plan = planImport(await file.text(), store.db.settings.subjects, store.db.settings.terms, defaultTerm);
    showPreview(dlg.el, plan, file.name, () => void dlg.close());
  });
}

function showPreview(dialog: HTMLDialogElement, plan: ImportPlan, fileName: string, close: () => void): void {
  const body = dialog.querySelector('.dialog__body')!;
  const footer = dialog.querySelector('.dialog__footer')!;
  const resultCount = [...plan.students.values()].reduce((n, s) => n + s.results.size, 0);
  const existing = [...plan.students.keys()].filter((code) => store.findByCode(code)).length;

  const mode = h(
    'div',
    { class: 'radio-cards', role: 'radiogroup', 'aria-label': 'Import mode' },
    h('label', { class: 'radio-card' }, h('input', { type: 'radio', name: 'mode', value: 'merge', checked: true }), h('span', null, h('strong', null, 'Merge'), h('small', { class: 'muted' }, `Add new students and update ${existing} existing by ID.`))),
    h('label', { class: 'radio-card' }, h('input', { type: 'radio', name: 'mode', value: 'replace' }), h('span', null, h('strong', null, 'Replace all'), h('small', { class: 'muted' }, `Delete current ${store.db.students.length} students first.`))),
  );

  const errors = plan.errors.length
    ? h(
        'details',
        { class: 'import-errors', open: plan.students.size === 0 },
        h('summary', null, icon('alert', 14), ` ${plan.errors.length} row${plan.errors.length === 1 ? '' : 's'} skipped or adjusted`),
        h('ul', null, ...plan.errors.slice(0, MAX_ERRORS_SHOWN).map((e) => h('li', null, h('span', { class: 'muted' }, `Line ${e.line}: `), e.message))),
        plan.errors.length > MAX_ERRORS_SHOWN ? h('p', { class: 'muted' }, `…and ${plan.errors.length - MAX_ERRORS_SHOWN} more.`) : null,
      )
    : null;

  body.replaceChildren(
    ...[
    h('p', { class: 'muted' }, fileName),
    h(
      'dl',
      { class: 'import-summary' },
      h('div', null, h('dt', null, 'Students'), h('dd', null, String(plan.students.size))),
      h('div', null, h('dt', null, 'Results'), h('dd', null, String(resultCount))),
      h('div', null, h('dt', null, 'New subjects'), h('dd', null, String(plan.newSubjects.length))),
    ),
    plan.newSubjects.length || plan.newTerms.length ? h('p', { class: 'muted' }, 'Will add: ', [...plan.newSubjects, ...plan.newTerms.map((t) => `${t} (term)`)].join(', ')) : null,
    errors,
    plan.students.size ? mode : h('p', null, 'Nothing to import.'),
    ].filter((n): n is NonNullable<typeof n> => n !== null),
  );

  const confirm = h('button', { type: 'button', class: 'btn btn--primary', disabled: plan.students.size === 0 }, `Import ${plan.students.size} student${plan.students.size === 1 ? '' : 's'}`);
  const back = h('button', { type: 'button', class: 'btn btn--secondary', onclick: close }, 'Cancel');
  footer.replaceChildren(back, confirm);
  confirm.focus();

  confirm.addEventListener('click', () => {
    const chosen = (mode.querySelector('input:checked') as HTMLInputElement).value as 'merge' | 'replace';
    const previous = store.db;
    store.replace(applyImport(store.db, plan, chosen), { kind: 'import', message: `Imported ${plan.students.size} students from ${fileName} (${chosen})` });
    close();
    toast(`Imported ${plan.students.size} students`, { tone: 'success', action: { label: 'Undo', run: () => store.replace(previous, { kind: 'restore', message: `Undid import of ${fileName}` }) } });
  });
}
