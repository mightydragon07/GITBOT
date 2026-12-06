import { h } from './dom';
import { icon, type IconName } from './icons';
import { reducedMotion } from './motion';

export interface Command {
  id: string;
  section: 'Actions' | 'Students' | 'Go to';
  label: string;
  hint?: string;
  keywords?: string;
  icon: IconName | HTMLElement;
  shortcut?: string;
  run: () => void;
}

/**
 * Subsequence match with bonuses for word starts and consecutive letters.
 * Returns null when not every query character appears in order.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase().replace(/\s+/g, '');
  if (!q) return 0;
  const t = text.toLowerCase();
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (const ch of q) {
    const idx = t.indexOf(ch, ti);
    if (idx < 0) return null;
    score += 1;
    if (idx === prev + 1) score += 3;
    if (idx === 0 || /[\s\-_(,·]/.test(t[idx - 1]!)) score += 4;
    score -= Math.min(idx - ti, 5) * 0.2;
    prev = idx;
    ti = idx + 1;
  }
  return score - t.length * 0.01;
}

const MAX_RESULTS = 40;
let open = false;

export function openPalette(commands: () => Command[]): void {
  if (open) return;
  open = true;
  const all = commands();

  const input = h('input', { class: 'palette__input', type: 'text', placeholder: 'Type a command or search students…', 'aria-label': 'Command', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'palette-list', 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: false });
  const list = h('div', { class: 'palette__list', id: 'palette-list', role: 'listbox', 'aria-label': 'Results' });
  const empty = h('p', { class: 'palette__empty muted', hidden: true }, 'No matches.');
  const panel = h(
    'div',
    { class: 'palette' },
    h('div', { class: 'palette__search' }, icon('search', 18), input, h('kbd', null, 'Esc')),
    list,
    empty,
    h('footer', { class: 'palette__foot muted' }, h('span', null, h('kbd', null, '↑'), h('kbd', null, '↓'), ' to navigate'), h('span', null, h('kbd', null, '↵'), ' to select')),
  );
  const dialog = h('dialog', { class: 'dialog dialog--palette', 'aria-label': 'Command palette' }, panel);

  let shown: Command[] = [];
  let active = 0;

  const close = (then?: () => void) => {
    const finish = () => {
      dialog.close();
      dialog.remove();
      open = false;
      then?.();
    };
    if (reducedMotion()) return finish();
    dialog.classList.add('is-closing');
    setTimeout(finish, 120);
  };

  const setActive = (i: number) => {
    active = Math.max(0, Math.min(shown.length - 1, i));
    list.querySelectorAll<HTMLElement>('.palette__item').forEach((el, idx) => {
      el.setAttribute('aria-selected', String(idx === active));
      if (idx === active) {
        input.setAttribute('aria-activedescendant', el.id);
        el.scrollIntoView({ block: 'nearest' });
      }
    });
  };

  const render = () => {
    const q = input.value.trim();
    const scored = all
      .map((c) => ({ c, s: fuzzyScore(q, `${c.label} ${c.hint ?? ''} ${c.keywords ?? ''}`) }))
      .filter((x): x is { c: Command; s: number } => x.s !== null);
    // With no query: actions first, then a few students. With a query: best matches first.
    if (q) scored.sort((a, b) => b.s - a.s);
    shown = (q ? scored : scored.filter((x) => x.c.section !== 'Students').concat(scored.filter((x) => x.c.section === 'Students').slice(0, 5))).slice(0, MAX_RESULTS).map((x) => x.c);

    const sections = new Map<string, Command[]>();
    for (const c of shown) sections.set(c.section, [...(sections.get(c.section) ?? []), c]);
    shown = [...sections.values()].flat();
    let i = 0;
    list.replaceChildren(
      ...[...sections].map(([name, items]) =>
        h(
          'div',
          { class: 'palette__group', role: 'group', 'aria-label': name },
          h('div', { class: 'palette__section', 'aria-hidden': 'true' }, name),
          ...items.map((c) => {
            const idx = i++;
            const el = h(
              'div',
              { class: 'palette__item', role: 'option', id: `pal-${idx}`, 'aria-selected': 'false' },
              h('span', { class: 'palette__icon' }, typeof c.icon === 'string' ? icon(c.icon, 16) : c.icon),
              h('span', { class: 'palette__label' }, c.label, c.hint ? h('span', { class: 'palette__hint muted' }, c.hint) : null),
              c.shortcut ? h('kbd', null, c.shortcut) : null,
            );
            el.addEventListener('mousemove', () => active !== idx && setActive(idx));
            el.addEventListener('click', () => choose(idx));
            return el;
          }),
        ),
      ),
    );
    empty.hidden = shown.length > 0;
    setActive(0);
  };

  const choose = (i: number) => {
    const c = shown[i];
    if (c) close(c.run);
  };

  input.addEventListener('input', render);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(active + 1 >= shown.length ? 0 : active + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(active - 1 < 0 ? shown.length - 1 : active - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(active);
    }
  });
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });
  dialog.addEventListener('mousedown', (e) => {
    if (e.target === dialog) close();
  });

  document.body.append(dialog);
  dialog.showModal();
  render();
  input.focus();
}
