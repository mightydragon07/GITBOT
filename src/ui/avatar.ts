import { h, svg } from './dom';

/** Eight tints; each student keeps the same one because it's derived from their ID. */
const TINTS = 8;

function hash(s: string): number {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619);
  return x >>> 0;
}

export function initials(name: string): string {
  const parts = name.trim().split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0]![0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]![0] ?? '') : '';
  return (first + last).toUpperCase();
}

export function avatar(name: string, key: string, size: 'sm' | 'md' | 'lg' = 'sm'): HTMLElement {
  return h('span', { class: `avatar avatar--${size} avatar--t${hash(key) % TINTS}`, 'aria-hidden': 'true' }, initials(name));
}

/**
 * A tiny trend line. `values` may contain nulls (terms without data), which break the line.
 * Scale is fixed 0–100 so sparklines are comparable with each other.
 */
export function sparkline(values: (number | null)[], label: string, opts: { width?: number; height?: number; refLine?: number } = {}): SVGSVGElement {
  const w = opts.width ?? 96;
  const h2 = opts.height ?? 28;
  const pad = 3;
  const n = values.length;
  const x = (i: number) => (n <= 1 ? w / 2 : pad + (i * (w - pad * 2)) / (n - 1));
  const y = (v: number) => pad + ((100 - v) * (h2 - pad * 2)) / 100;

  const segments: string[] = [];
  let current = '';
  values.forEach((v, i) => {
    if (v === null) {
      if (current) segments.push(current);
      current = '';
      return;
    }
    current += `${current ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
  });
  if (current) segments.push(current);

  const lastIdx = values.map((v, i) => (v === null ? -1 : i)).filter((i) => i >= 0).pop();
  const root = svg('svg', { class: 'spark', viewBox: `0 0 ${w} ${h2}`, width: w, height: h2, role: 'img', 'aria-label': label });
  if (opts.refLine !== undefined) root.append(svg('line', { class: 'spark__ref', x1: 0, x2: w, y1: y(opts.refLine), y2: y(opts.refLine) }));
  for (const d of segments) root.append(svg('path', { class: 'spark__line', d }));
  if (lastIdx !== undefined) root.append(svg('circle', { class: 'spark__dot', cx: x(lastIdx), cy: y(values[lastIdx]!), r: 2.5 }));
  return root;
}
