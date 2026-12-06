import { store } from '../store';
import type { ActivityKind } from '../types';
import { openDialog } from './dialog';
import { h } from './dom';
import { icon, type IconName } from './icons';

const KIND_ICON: Record<ActivityKind, IconName> = {
  add: 'plus',
  edit: 'pencil',
  delete: 'trash',
  import: 'upload',
  restore: 'history',
  settings: 'settings',
  score: 'check',
};

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

export function openActivity(): void {
  const entries = store.db.activity;
  const days = new Map<string, typeof entries>();
  for (const e of entries) {
    const key = dayLabel(e.at);
    days.set(key, [...(days.get(key) ?? []), e]);
  }

  const body = entries.length
    ? h(
        'div',
        { class: 'activity' },
        ...[...days].map(([day, list]) =>
          h(
            'section',
            null,
            h('h3', { class: 'activity__day' }, day),
            h(
              'ol',
              { class: 'activity__list' },
              ...list.map((e) =>
                h(
                  'li',
                  { class: `activity__item activity__item--${e.kind}` },
                  h('span', { class: 'activity__icon' }, icon(KIND_ICON[e.kind], 14)),
                  h('span', { class: 'activity__msg' }, e.message, e.by ? h('small', { class: 'muted' }, ` · ${e.by}`) : null),
                  h('time', { class: 'muted num', datetime: e.at }, new Date(e.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })),
                ),
              ),
            ),
          ),
        ),
      )
    : h('p', { class: 'muted' }, 'No changes recorded yet. Adds, edits, score changes, deletions, imports and settings changes appear here.');

  openDialog({ title: 'Activity', description: `Last ${entries.length} change${entries.length === 1 ? '' : 's'} (up to 300 are kept)`, variant: 'sheet', body });
}
