import { h } from './dom';
import { icon } from './icons';
import { reducedMotion } from './motion';

export interface DialogHandle {
  el: HTMLDialogElement;
  close: () => Promise<void>;
  /** Resolves once the dialog has fully closed. */
  closed: Promise<void>;
}

interface DialogOptions {
  title: string;
  description?: string;
  variant?: 'modal' | 'sheet';
  size?: 'sm' | 'md' | 'lg';
  body: Node;
  footer?: Node[];
  /** Return false to keep the dialog open (e.g. unsaved changes). */
  beforeClose?: () => boolean | Promise<boolean>;
}

let counter = 0;

export function openDialog(opts: DialogOptions): DialogHandle {
  const id = `dlg-${++counter}`;
  let resolveClosed!: () => void;
  const closed = new Promise<void>((r) => (resolveClosed = r));
  let closing = false;

  const el = h(
    'dialog',
    { class: `dialog dialog--${opts.variant ?? 'modal'} dialog--${opts.size ?? 'md'}`, 'aria-labelledby': `${id}-title`, ...(opts.description ? { 'aria-describedby': `${id}-desc` } : {}) },
    h(
      'div',
      { class: 'dialog__panel' },
      h(
        'header',
        { class: 'dialog__header' },
        h('div', null, h('h2', { id: `${id}-title`, class: 'dialog__title' }, opts.title), opts.description ? h('p', { id: `${id}-desc`, class: 'dialog__desc' }, opts.description) : null),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onclick: () => void close() }, icon('x', 18)),
      ),
      h('div', { class: 'dialog__body' }, opts.body),
      opts.footer?.length ? h('footer', { class: 'dialog__footer' }, ...opts.footer) : null,
    ),
  );

  async function close(force = false): Promise<void> {
    if (closing) return closed;
    if (!force && opts.beforeClose && !(await opts.beforeClose())) return;
    closing = true;
    if (!reducedMotion()) {
      el.classList.add('is-closing');
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        el.addEventListener('animationend', done, { once: true });
        setTimeout(done, 400); // safety net if animations are disabled
      });
    }
    el.close();
    el.remove();
    resolveClosed();
  }

  el.addEventListener('cancel', (e) => {
    e.preventDefault();
    void close();
  });
  // Clicking the backdrop (the dialog element itself, outside the panel) closes it.
  el.addEventListener('mousedown', (e) => {
    if (e.target === el) void close();
  });

  document.body.append(el);
  el.showModal();
  return { el, close: () => close(true), closed };
}

export function confirmDialog(opts: { title: string; message: string; confirmLabel: string; danger?: boolean }): Promise<boolean> {
  let result = false;
  const confirmBtn = h('button', { type: 'button', class: `btn ${opts.danger ? 'btn--danger' : 'btn--primary'}` }, opts.confirmLabel);
  const cancelBtn = h('button', { type: 'button', class: 'btn btn--secondary' }, 'Cancel');
  const dlg = openDialog({ title: opts.title, size: 'sm', body: h('p', { class: 'muted' }, opts.message), footer: [cancelBtn, confirmBtn] });
  confirmBtn.addEventListener('click', () => {
    result = true;
    void dlg.close();
  });
  cancelBtn.addEventListener('click', () => void dlg.close());
  cancelBtn.focus();
  return dlg.closed.then(() => result);
}
