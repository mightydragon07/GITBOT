import { h } from './dom';
import { icon } from './icons';
import { DURATION, EASE_OUT, reducedMotion } from './motion';

interface ToastOptions {
  tone?: 'default' | 'success' | 'error';
  action?: { label: string; run: () => void };
  duration?: number;
}

let region: HTMLElement | null = null;

function getRegion(): HTMLElement {
  region ??= document.body.appendChild(h('div', { class: 'toast-region', role: 'status', 'aria-live': 'polite' }));
  return region;
}

export function toast(message: string, opts: ToastOptions = {}): void {
  const tone = opts.tone ?? 'default';
  const duration = opts.duration ?? (opts.action ? 6000 : 3500);
  let timer = 0;

  const dismiss = () => {
    window.clearTimeout(timer);
    if (!el.isConnected) return;
    if (reducedMotion()) return el.remove();
    el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(8px) scale(0.98)' }], { duration: DURATION.fast, easing: 'ease-in', fill: 'forwards' }).finished.then(() => el.remove());
  };

  const el = h(
    'div',
    { class: `toast toast--${tone}` },
    tone !== 'default' ? icon(tone === 'success' ? 'check' : 'alert') : null,
    h('span', { class: 'toast__msg' }, message),
    opts.action
      ? h('button', { class: 'btn btn--ghost btn--sm toast__action', type: 'button', onclick: () => { opts.action!.run(); dismiss(); } }, opts.action.label)
      : null,
    h('button', { class: 'icon-btn icon-btn--sm', type: 'button', 'aria-label': 'Dismiss', onclick: dismiss }, icon('x', 14)),
  );

  el.addEventListener('mouseenter', () => window.clearTimeout(timer));
  el.addEventListener('mouseleave', () => (timer = window.setTimeout(dismiss, 2000)));
  getRegion().append(el);
  if (!reducedMotion()) el.animate([{ opacity: 0, transform: 'translateY(12px) scale(0.98)' }, { opacity: 1, transform: 'none' }], { duration: DURATION.base, easing: EASE_OUT });
  timer = window.setTimeout(dismiss, duration);
}
