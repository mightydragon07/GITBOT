/** Motion tokens, kept in step with the CSS custom properties in tokens.css. */
export const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const EASE_IN_OUT = 'cubic-bezier(0.65, 0, 0.35, 1)';
export const DURATION = { fast: 140, base: 220, slow: 360 } as const;

const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
export const reducedMotion = (): boolean => reduceQuery.matches;

/**
 * FLIP: records where keyed children are, lets `mutate` change the DOM, then animates
 * each surviving child from its old position to its new one. New children fade in;
 * removed children are animated out before `mutate` runs.
 */
export async function flip(container: HTMLElement, mutate: () => void, opts: { removing?: Set<string> } = {}): Promise<void> {
  const keyed = () => [...container.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !!c.dataset.key);
  if (reducedMotion()) {
    mutate();
    return;
  }

  if (opts.removing?.size) {
    const leaving = keyed().filter((el) => opts.removing!.has(el.dataset.key!));
    await Promise.all(
      leaving.map((el) => el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(-12px)' }], { duration: DURATION.fast, easing: EASE_IN_OUT, fill: 'forwards' }).finished.catch(() => undefined)),
    );
  }

  const before = new Map(keyed().map((el) => [el.dataset.key!, el.getBoundingClientRect().top]));
  mutate();
  let enterIndex = 0;
  for (const el of keyed()) {
    const prevTop = before.get(el.dataset.key!);
    if (prevTop === undefined) {
      el.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], {
        duration: DURATION.base,
        delay: Math.min(enterIndex++ * 18, 180),
        easing: EASE_OUT,
        fill: 'backwards',
      });
      continue;
    }
    const dy = prevTop - el.getBoundingClientRect().top;
    if (Math.abs(dy) < 1) continue;
    el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: DURATION.slow, easing: EASE_OUT });
  }
}

const running = new WeakMap<HTMLElement, number>();

/** Animates a number in an element from its current value to `to`, only when it changed. */
export function tweenNumber(el: HTMLElement, to: number | null, format: (n: number | null) => string): void {
  const from = el.dataset.value === undefined || el.dataset.value === '' ? null : Number(el.dataset.value);
  el.dataset.value = to === null ? '' : String(to);
  if (to === null || from === null || from === to || reducedMotion()) {
    el.textContent = format(to);
    return;
  }
  cancelAnimationFrame(running.get(el) ?? 0);
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min((now - start) / 600, 1);
    const eased = 1 - Math.pow(1 - t, 4);
    el.textContent = format(Math.round((from + (to - from) * eased) * 10) / 10);
    if (t < 1) running.set(el, requestAnimationFrame(step));
  };
  running.set(el, requestAnimationFrame(step));
}

/** Cross-fades a region's content using the View Transitions API where available. */
export function crossfade(update: () => void): void {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (!doc.startViewTransition || reducedMotion()) update();
  else doc.startViewTransition(update);
}
