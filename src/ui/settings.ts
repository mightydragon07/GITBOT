import { normalizeBands, round1, uid } from '../grading';
import { InvalidDataError, migrate } from '../migrate';
import * as cloud from '../storage/cloud';
import { store } from '../store';
import type { GradeBand, Settings, Subject, Term, ThemePreference } from '../types';
import { confirmDialog, openDialog } from './dialog';
import { download, fmt, h, pickFile } from './dom';
import { icon } from './icons';
import { openActivity } from './activity';
import { toast } from './toast';

export function backup(): void {
  download(`veritas-backup-${fmt.today()}.json`, JSON.stringify(store.db, null, 2), 'application/json');
  toast('Backup downloaded', { tone: 'success' });
}

export async function restore(): Promise<void> {
  const file = await pickFile('application/json,.json');
  if (!file) return;
  try {
    const db = migrate(JSON.parse(await file.text()));
    const ok = await confirmDialog({
      title: 'Restore backup?',
      message: `This replaces all current data (${store.db.students.length} students) with the backup's ${db.students.length} students and its settings.`,
      confirmLabel: 'Replace and restore',
      danger: true,
    });
    if (!ok) return;
    const previous = store.db;
    store.replace(db, { kind: 'restore', message: `Restored backup with ${db.students.length} students` });
    toast(`Restored ${db.students.length} students`, { tone: 'success', action: { label: 'Undo', run: () => store.replace(previous, { kind: 'restore', message: 'Undid backup restore' }) } });
  } catch (err) {
    toast(err instanceof InvalidDataError || err instanceof SyntaxError ? 'That file is not a valid Veritas backup.' : `Restore failed: ${(err as Error).message}`, { tone: 'error' });
  }
}

function section(title: string, desc: string, ...content: Node[]): HTMLElement {
  return h('section', { class: 'settings-section' }, h('div', { class: 'settings-section__head' }, h('h3', null, title), h('p', { class: 'muted' }, desc)), h('div', { class: 'settings-section__body' }, ...content));
}

export function openSettings(): void {
  const draft: Settings = structuredClone(store.db.settings);
  const resultCount = (subjectId: string) => store.db.students.reduce((n, s) => n + s.results.filter((r) => r.subjectId === subjectId).length, 0);
  const termCount = (termId: string) => store.db.students.reduce((n, s) => n + s.results.filter((r) => r.termId === termId).length, 0);
  const error = h('p', { class: 'field__error', role: 'alert' });

  // --- Pass mark ---
  const passInput = h('input', { id: 'set-pass', class: 'input input--score', type: 'number', min: '0', max: '100', step: '0.1', value: String(draft.passMark) });
  const passField = h('div', { class: 'field field--inline' }, h('label', { class: 'field__label', for: 'set-pass' }, 'Pass mark'), h('div', { class: 'input-suffix' }, passInput, h('span', null, '%')));

  // --- Grade bands ---
  const bandsEl = h('div', { class: 'band-list' });
  const renderBands = () => {
    bandsEl.replaceChildren(
      ...draft.bands.map((band: GradeBand, i) =>
        h(
          'div',
          { class: 'band-row' },
          h('input', { class: 'input input--letter', value: band.letter, maxlength: 3, 'aria-label': `Grade ${i + 1} letter`, oninput: (e: Event) => (band.letter = (e.target as HTMLInputElement).value) }),
          h('span', { class: 'muted' }, 'from'),
          h('div', { class: 'input-suffix' }, h('input', { class: 'input input--score', type: 'number', min: '0', max: '100', step: '0.1', value: String(band.min), 'aria-label': `Grade ${i + 1} minimum`, oninput: (e: Event) => (band.min = Number((e.target as HTMLInputElement).value)) }), h('span', null, '%')),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Remove grade ${band.letter}`, disabled: draft.bands.length <= 2, onclick: () => { draft.bands.splice(i, 1); renderBands(); } }, icon('trash', 16)),
        ),
      ),
      h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => { draft.bands.push({ letter: '', min: 0 }); renderBands(); (bandsEl.querySelector('.band-row:last-of-type input') as HTMLInputElement | null)?.focus(); } }, icon('plus', 14), 'Add grade'),
    );
  };
  renderBands();

  // --- Subjects ---
  const subjectsEl = h('div', { class: 'subject-list' });
  const newSubject = h('input', { class: 'input', placeholder: 'New subject name', 'aria-label': 'New subject name' });
  const addSubject = () => {
    const name = newSubject.value.trim();
    if (!name) return;
    if (draft.subjects.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
      error.textContent = `"${name}" already exists.`;
      return;
    }
    draft.subjects.push({ id: uid(), name, weight: 1 });
    newSubject.value = '';
    error.textContent = '';
    renderSubjects();
  };
  newSubject.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addSubject();
    }
  });
  const renderSubjects = () => {
    subjectsEl.replaceChildren(
      ...draft.subjects.map((subject: Subject, i) => {
        const count = resultCount(subject.id);
        return h(
          'div',
          { class: 'subject-row' },
          h('input', { class: 'input', value: subject.name, 'aria-label': `Subject ${i + 1} name`, oninput: (e: Event) => (subject.name = (e.target as HTMLInputElement).value) }),
          h('div', { class: 'input-prefix', title: 'Weight in the overall average' }, h('span', null, '×'), h('input', { class: 'input input--weight', type: 'number', min: '0', max: '10', step: '0.5', value: String(subject.weight), 'aria-label': `${subject.name} weight`, oninput: (e: Event) => (subject.weight = Number((e.target as HTMLInputElement).value)) })),
          h('span', { class: 'muted subject-row__count' }, count ? `${count} result${count === 1 ? '' : 's'}` : 'unused'),
          h('button', {
            type: 'button',
            class: 'icon-btn',
            'aria-label': `Remove ${subject.name}`,
            disabled: draft.subjects.length <= 1,
            onclick: async () => {
              if (count && !(await confirmDialog({ title: `Remove ${subject.name}?`, message: `${count} student result${count === 1 ? '' : 's'} for this subject will be deleted when you save.`, confirmLabel: 'Remove subject', danger: true }))) return;
              draft.subjects.splice(i, 1);
              renderSubjects();
            },
          }, icon('trash', 16)),
        );
      }),
      h('div', { class: 'subject-row subject-row--new' }, newSubject, h('button', { type: 'button', class: 'btn btn--secondary btn--sm', onclick: addSubject }, icon('plus', 14), 'Add')),
    );
  };
  renderSubjects();

  // --- Terms ---
  const termsEl = h('div', { class: 'subject-list' });
  const newTerm = h('input', { class: 'input', placeholder: 'New term, e.g. Term 2 or Midterm', 'aria-label': 'New term name' });
  const addTerm = () => {
    const name = newTerm.value.trim();
    if (!name) return;
    if (draft.terms.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
      error.textContent = `"${name}" already exists.`;
      return;
    }
    draft.terms.push({ id: uid(), name });
    newTerm.value = '';
    error.textContent = '';
    renderTerms();
  };
  newTerm.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addTerm();
    }
  });
  const move = (i: number, d: -1 | 1) => {
    const [t] = draft.terms.splice(i, 1);
    draft.terms.splice(i + d, 0, t!);
    renderTerms();
  };
  const renderTerms = () => {
    termsEl.replaceChildren(
      ...draft.terms.map((term: Term, i) => {
        const count = termCount(term.id);
        return h(
          'div',
          { class: 'subject-row subject-row--term' },
          h('input', { class: 'input', value: term.name, 'aria-label': `Term ${i + 1} name`, oninput: (e: Event) => (term.name = (e.target as HTMLInputElement).value) }),
          h('span', { class: 'muted subject-row__count' }, count ? `${count} result${count === 1 ? '' : 's'}` : 'empty'),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Move ${term.name} earlier`, disabled: i === 0, onclick: () => move(i, -1) }, icon('arrowUp', 15)),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Move ${term.name} later`, disabled: i === draft.terms.length - 1, onclick: () => move(i, 1) }, icon('arrowDown', 15)),
          h('button', {
            type: 'button',
            class: 'icon-btn',
            'aria-label': `Remove ${term.name}`,
            disabled: draft.terms.length <= 1,
            onclick: async () => {
              if (count && !(await confirmDialog({ title: `Remove ${term.name}?`, message: `${count} result${count === 1 ? '' : 's'} recorded in this term will be deleted when you save.`, confirmLabel: 'Remove term', danger: true }))) return;
              draft.terms.splice(i, 1);
              renderTerms();
            },
          }, icon('trash', 16)),
        );
      }),
      h('div', { class: 'subject-row subject-row--new' }, newTerm, h('button', { type: 'button', class: 'btn btn--secondary btn--sm', onclick: addTerm }, icon('plus', 14), 'Add')),
    );
  };
  renderTerms();

  // --- Theme ---
  const themes: [ThemePreference, string, Parameters<typeof icon>[0]][] = [['system', 'System', 'monitor'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']];
  const themeEl = h(
    'div',
    { class: 'segmented', role: 'radiogroup', 'aria-label': 'Theme' },
    ...themes.map(([value, label, ic]) =>
      h('label', { class: 'segmented__item' }, h('input', { type: 'radio', name: 'theme', value, checked: draft.theme === value, onchange: () => (draft.theme = value) }), icon(ic, 14), label),
    ),
  );

  // --- Sync ---
  const syncEl = h('div', { class: 'sync-box' });
  const renderSync = () => {
    if (!cloud.cloudConfigured) {
      syncEl.replaceChildren(h('p', { class: 'muted' }, 'Data is stored in this browser. Cloud sync is not set up for this deployment — see the README to connect a Supabase project. Use backups to move data between devices.'));
      return;
    }
    const user = store.cloudUser;
    if (user) {
      syncEl.replaceChildren(
        h('p', null, icon('cloud', 16), ' Signed in as ', h('strong', null, user.email), '. Changes sync automatically.'),
        h('button', { type: 'button', class: 'btn btn--secondary btn--sm', onclick: async () => { await cloud.signOut(); toast('Signed out. Data stays on this device.'); renderSync(); } }, 'Sign out'),
      );
      return;
    }
    const email = h('input', { class: 'input', type: 'email', placeholder: 'you@school.edu', 'aria-label': 'Email for sign-in link', autocomplete: 'email' });
    const send = h('button', { type: 'button', class: 'btn btn--secondary btn--sm' }, 'Email me a sign-in link');
    send.addEventListener('click', async () => {
      if (!email.checkValidity() || !email.value) return email.reportValidity();
      send.disabled = true;
      try {
        await cloud.sendMagicLink(email.value);
        toast(`Sign-in link sent to ${email.value}`, { tone: 'success' });
      } catch (err) {
        toast(`Could not send link: ${(err as Error).message}`, { tone: 'error' });
      } finally {
        send.disabled = false;
      }
    });
    syncEl.replaceChildren(h('p', { class: 'muted' }, 'Sign in to sync this gradebook across devices.'), h('div', { class: 'inline-form' }, email, send));
  };
  renderSync();

  const body = h(
    'div',
    { class: 'settings' },
    section('Grading', 'Scores at or above the pass mark count as passing. Letter grades use the bands below.', passField, bandsEl),
    section('Terms', 'Assessment periods, oldest first. Trends and term-on-term changes follow this order.', termsEl),
    section('Subjects', 'Weights set how much each subject counts towards a student\'s average (×0 leaves it out). Removing a subject deletes its results.', subjectsEl),
    section('Appearance', 'Follow your system setting or choose one.', themeEl),
    section('Cloud sync', 'Keep data in step across devices.', syncEl),
    section(
      'Data',
      'Backups include every student, result and setting.',
      h(
        'div',
        { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn btn--secondary btn--sm', onclick: () => void dlg.close().then(openActivity) }, icon('history', 14), 'Activity log'),
        h('button', { type: 'button', class: 'btn btn--secondary btn--sm', onclick: backup }, icon('download', 14), 'Download backup'),
        h('button', { type: 'button', class: 'btn btn--secondary btn--sm', onclick: () => void restore().then(() => void dlg.close()) }, icon('upload', 14), 'Restore backup'),
        h('button', {
          type: 'button',
          class: 'btn btn--danger-ghost btn--sm',
          onclick: async () => {
            if (!(await confirmDialog({ title: 'Delete all students?', message: `All ${store.db.students.length} students and their results will be deleted. Settings are kept. Download a backup first if you may need them.`, confirmLabel: 'Delete everything', danger: true }))) return;
            const undo = store.deleteStudents(new Set(store.db.students.map((s) => s.id)));
            void dlg.close();
            toast('All students deleted', { action: { label: 'Undo', run: undo } });
          },
        }, icon('trash', 14), 'Delete all students'),
      ),
    ),
    error,
  );

  const save = h('button', { type: 'button', class: 'btn btn--primary' }, 'Save settings');
  const cancel = h('button', { type: 'button', class: 'btn btn--secondary' }, 'Cancel');
  const dlg = openDialog({ title: 'Settings', variant: 'sheet', body, footer: [cancel, save] });
  cancel.addEventListener('click', () => void dlg.close());

  save.addEventListener('click', () => {
    const pass = Number(passInput.value);
    if (passInput.value === '' || !Number.isFinite(pass) || pass < 0 || pass > 100) {
      error.textContent = 'Pass mark must be between 0 and 100.';
      return passInput.focus();
    }
    const letters = draft.bands.map((b) => b.letter.trim()).filter(Boolean);
    if (letters.length !== draft.bands.length) return void (error.textContent = 'Every grade needs a letter.');
    if (new Set(letters).size !== letters.length) return void (error.textContent = 'Grade letters must be unique.');
    if (draft.subjects.some((s) => !s.name.trim())) return void (error.textContent = 'Subject names cannot be blank.');
    const names = draft.subjects.map((s) => s.name.trim().toLowerCase());
    if (new Set(names).size !== names.length) return void (error.textContent = 'Subject names must be unique.');
    if (draft.subjects.some((s) => !Number.isFinite(s.weight) || s.weight < 0 || s.weight > 10)) return void (error.textContent = 'Subject weights must be between 0 and 10.');
    if (draft.terms.some((t) => !t.name.trim())) return void (error.textContent = 'Term names cannot be blank.');
    const termNames = draft.terms.map((t) => t.name.trim().toLowerCase());
    if (new Set(termNames).size !== termNames.length) return void (error.textContent = 'Term names must be unique.');

    store.updateSettings({
      ...draft,
      passMark: round1(pass),
      bands: normalizeBands(draft.bands),
      subjects: draft.subjects.map((s) => ({ ...s, name: s.name.trim(), weight: round1(s.weight) })),
      terms: draft.terms.map((t) => ({ ...t, name: t.name.trim() })),
    });
    void dlg.close();
    toast('Settings saved', { tone: 'success' });
  });
}
