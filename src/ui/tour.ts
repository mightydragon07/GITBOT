import { prefs, savePrefs } from '../prefs';
import { h } from './dom';
import { DURATION, EASE_OUT, reducedMotion } from './motion';

interface Step {
  target: string;
  title: string;
  body: string;
}

const STEPS: Step[] = [
  { target: '#scope', title: 'Choose what you’re looking at', body: 'Pick a term, a class and a subject. Every number, chart and the table follow this choice.' },
  { target: '#open-palette', title: 'Jump anywhere with ⌘K', body: 'Search students, switch terms or run any action without leaving the keyboard.' },
  { target: '#risk-panel', title: 'See who needs attention', body: 'Students below the pass mark, just above it, or slipping since last term are listed here.' },
  { target: '#student-table', title: 'Enter marks quickly', body: 'Choose a subject above, then click a score to edit it. Enter saves and moves to the next student.' },
];

let active = false;

/** A short coach-mark tour, shown once per device. */
export function startTour(force = false): void {
  if (active || (prefs.tourDone && !force)) return;
  active = true;
  let i = 0;

  const card = h('div', { class: 'tour', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'tour-title' });
  const ring = h('div', { class: 'tour-ring', 'aria-hidden': 'true' });
  document.body.append(ring, card);

  const end = () => {
    savePrefs({ tourDone: true });
    active = false;
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place);
    document.removeEventListener('keydown', onKey);
    card.remove();
    ring.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') end();
  };

  function place(): void {
    const step = STEPS[i]!;
    const target = document.querySelector<HTMLElement>(step.target);
    if (!target) return;
    const r = target.getBoundingClientRect();
    const pad = 6;
    Object.assign(ring.style, { transform: `translate(${r.left - pad}px, ${r.top - pad}px)`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    const c = card.getBoundingClientRect();
    const below = r.bottom + 12 + c.height < window.innerHeight;
    const top = below ? r.bottom + 12 : Math.max(12, r.top - c.height - 12);
    const left = Math.min(window.innerWidth - c.width - 12, Math.max(12, r.left));
    card.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  function show(): void {
    const step = STEPS[i]!;
    const target = document.querySelector<HTMLElement>(step.target);
    if (!target) return next();
    target.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    const last = i === STEPS.length - 1;
    card.replaceChildren(
      h('p', { class: 'tour__step muted' }, `${i + 1} of ${STEPS.length}`),
      h('h2', { id: 'tour-title', class: 'tour__title' }, step.title),
      h('p', { class: 'tour__body' }, step.body),
      h(
        'div',
        { class: 'tour__actions' },
        h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: end }, 'Skip tour'),
        h('button', { type: 'button', class: 'btn btn--primary btn--sm', onclick: next, id: 'tour-next' }, last ? 'Done' : 'Next'),
      ),
    );
    setTimeout(place, reducedMotion() ? 0 : 320);
    if (!reducedMotion()) card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DURATION.base, easing: EASE_OUT });
    (card.querySelector('#tour-next') as HTMLElement).focus({ preventScroll: true });
  }

  function next(): void {
    i++;
    if (i >= STEPS.length) return end();
    show();
  }

  window.addEventListener('resize', place);
  window.addEventListener('scroll', place, { passive: true });
  document.addEventListener('keydown', onKey);
  show();
}
