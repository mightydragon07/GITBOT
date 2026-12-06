import type { BandCount, SubjectStat, TermPoint } from '../stats';
import { fmt, h, svg } from './dom';

/**
 * Bar charts built from HTML so bars persist between renders: when data changes, the
 * existing bars transition to their new size instead of being redrawn.
 * Single-series charts in one hue; the chart title names the series, so no legend.
 */

let tooltip: HTMLElement | null = null;

export function showTip(target: Element, lines: [string, string][]): void {
  tooltip ??= document.body.appendChild(h('div', { class: 'chart-tip', role: 'presentation' }));
  tooltip.replaceChildren(...lines.map(([k, v], i) => (i === 0 ? h('strong', null, k) : h('div', { class: 'chart-tip__row' }, h('span', null, k), h('span', { class: 'num' }, v)))));
  const r = target.getBoundingClientRect();
  const tip = tooltip.getBoundingClientRect();
  const left = Math.min(window.innerWidth - tip.width - 8, Math.max(8, r.left + r.width / 2 - tip.width / 2));
  const top = r.top - tip.height - 8 < 8 ? r.bottom + 8 : r.top - tip.height - 8;
  tooltip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  tooltip.classList.add('is-visible');
}

export function hideTip(): void {
  tooltip?.classList.remove('is-visible');
}

export function bindTip(el: HTMLElement, lines: () => [string, string][]): void {
  el.addEventListener('mouseenter', () => showTip(el, lines()));
  el.addEventListener('mouseleave', hideTip);
  el.addEventListener('focus', () => showTip(el, lines()));
  el.addEventListener('blur', hideTip);
}

function dataTable(caption: string, head: string[], rows: string[][]): HTMLTableElement {
  return h('table', { class: 'chart-table' }, h('caption', { class: 'sr-only' }, caption), h('thead', null, h('tr', null, ...head.map((c) => h('th', { scope: 'col' }, c)))), h('tbody', null, ...rows.map((r) => h('tr', null, ...r.map((c, i) => (i === 0 ? h('th', { scope: 'row' }, c) : h('td', { class: 'num' }, c)))))));
}

/** "Nice" axis maximum for small counts: 1, 2, 5, 10, 20, 50… */
function niceMax(n: number): number {
  if (n <= 4) return Math.max(n, 1);
  const pow = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= n) return m * pow;
  return 10 * pow;
}

export function renderDistribution(root: HTMLElement, data: BandCount[], scopeLabel: string, showTable: boolean): void {
  const total = data.reduce((a, d) => a + d.count, 0);
  const max = niceMax(Math.max(...data.map((d) => d.count), 0));

  if (showTable) {
    root.replaceChildren(dataTable(`Grade distribution, ${scopeLabel}`, ['Grade', 'From', 'Students', 'Share'], data.map((d) => [d.letter, `${d.min}%`, String(d.count), fmt.pct(Math.round(d.share * 1000) / 10)])));
    return;
  }

  let plot = root.querySelector<HTMLElement>('.colchart');
  if (!plot) {
    root.replaceChildren(
      (plot = h('div', { class: 'colchart', role: 'img' })),
    );
  }
  plot.setAttribute('aria-label', `Grade distribution, ${scopeLabel}: ${data.map((d) => `${d.letter} ${d.count}`).join(', ')}`);
  plot.style.setProperty('--cols', String(data.length));

  // Gridlines with labels at 0, ½ and max.
  let grid = plot.querySelector<HTMLElement>('.colchart__grid');
  if (!grid) plot.prepend((grid = h('div', { class: 'colchart__grid', 'aria-hidden': 'true' })));
  grid.replaceChildren(...[max, max / 2, 0].map((v) => h('div', { class: 'colchart__gridline' }, h('span', null, Number.isInteger(v) ? String(v) : ''))));

  const existing = new Map([...plot.querySelectorAll<HTMLElement>('.colchart__col')].map((el) => [el.dataset.key!, el]));
  const cols = data.map((d) => {
    let col = existing.get(d.letter);
    existing.delete(d.letter);
    if (!col) {
      col = h('div', { class: 'colchart__col', dataset: { key: d.letter }, tabindex: '0' }, h('div', { class: 'colchart__track' }, h('div', { class: 'colchart__bar' }, h('span', { class: 'colchart__value num' }))), h('div', { class: 'colchart__label' }));
      bindTip(col, () => {
        const cur = JSON.parse(col!.dataset.info!) as BandCount & { total: number };
        return [[`Grade ${cur.letter}`, ''], ['Range', `≥ ${cur.min}%`], ['Students', String(cur.count)], ['Share', cur.total ? fmt.pct(Math.round(cur.share * 1000) / 10) : '—']];
      });
    }
    col.dataset.info = JSON.stringify({ ...d, total });
    col.setAttribute('aria-label', `${d.letter}: ${d.count} student${d.count === 1 ? '' : 's'}`);
    const bar = col.querySelector<HTMLElement>('.colchart__bar')!;
    bar.style.setProperty('--h', `${(d.count / max) * 100}%`);
    bar.classList.toggle('is-zero', d.count === 0);
    col.querySelector('.colchart__value')!.textContent = d.count ? String(d.count) : '';
    col.querySelector('.colchart__label')!.textContent = d.letter;
    return col;
  });
  for (const stale of existing.values()) stale.remove();
  plot.append(...cols);
}

export function renderSubjectChart(root: HTMLElement, data: SubjectStat[], passMark: number, showTable: boolean): void {
  const rows = data.filter((d) => d.mean !== null).sort((a, b) => b.mean! - a.mean! || a.name.localeCompare(b.name));
  const unused = data.length - rows.length;

  if (showTable) {
    root.replaceChildren(dataTable('Average score by subject', ['Subject', 'Average', 'Pass rate', 'Results'], data.map((d) => [d.name, fmt.pct(d.mean), fmt.pct(d.passRate), String(d.count)])));
    return;
  }

  if (rows.length === 0) {
    root.replaceChildren(h('p', { class: 'chart-empty muted' }, 'Subject averages appear once results are recorded.'));
    return;
  }

  let plot = root.querySelector<HTMLElement>('.barchart');
  if (!plot) root.replaceChildren((plot = h('div', { class: 'barchart', role: 'img' })), h('p', { class: 'chart-note muted' }));
  plot.setAttribute('aria-label', `Average score by subject: ${rows.map((d) => `${d.name} ${fmt.pct(d.mean)}`).join(', ')}`);
  plot.style.setProperty('--pass-ratio', String(passMark / 100));

  let marker = plot.querySelector<HTMLElement>('.barchart__pass');
  if (!marker) plot.append((marker = h('div', { class: 'barchart__pass', 'aria-hidden': 'true' }, h('span', null))));
  marker.querySelector('span')!.textContent = `Pass ${passMark}%`;

  const existing = new Map([...plot.querySelectorAll<HTMLElement>('.barchart__row')].map((el) => [el.dataset.key!, el]));
  const before = new Map([...existing].map(([k, el]) => [k, el.getBoundingClientRect().top]));

  const els = rows.map((d) => {
    let row = existing.get(d.id);
    existing.delete(d.id);
    if (!row) {
      row = h('div', { class: 'barchart__row', dataset: { key: d.id }, tabindex: '0' }, h('span', { class: 'barchart__label' }), h('div', { class: 'barchart__track' }, h('div', { class: 'barchart__bar' })), h('span', { class: 'barchart__value num' }));
      bindTip(row, () => {
        const cur = JSON.parse(row!.dataset.info!) as SubjectStat;
        return [[cur.name, ''], ['Average', fmt.pct(cur.mean)], ['Pass rate', fmt.pct(cur.passRate)], ['Results', String(cur.count)]];
      });
    }
    row.dataset.info = JSON.stringify(d);
    row.setAttribute('aria-label', `${d.name}: average ${fmt.pct(d.mean)}, ${d.count} results`);
    row.querySelector('.barchart__label')!.textContent = d.name;
    row.querySelector<HTMLElement>('.barchart__bar')!.style.setProperty('--w', `${d.mean}%`);
    row.querySelector('.barchart__value')!.textContent = fmt.pct(d.mean);
    return row;
  });
  for (const stale of existing.values()) stale.remove();
  plot.append(...els);

  // Animate reordering when averages change rank.
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    for (const el of els) {
      const prev = before.get(el.dataset.key!);
      if (prev === undefined) continue;
      const dy = prev - el.getBoundingClientRect().top;
      if (Math.abs(dy) > 1) el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 360, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    }
  }
  const note = root.querySelector('.chart-note');
  if (note) note.textContent = unused ? `${unused} subject${unused === 1 ? '' : 's'} without results not shown.` : '';
}

/**
 * Class average by term: one line on a fixed 0–100 scale with the pass mark as a
 * dashed reference. Hovering anywhere in a term's column shows a crosshair and tooltip.
 */
export function renderTrend(root: HTMLElement, points: TermPoint[], passMark: number, showTable: boolean): void {
  if (showTable) {
    root.replaceChildren(dataTable('Class average by term', ['Term', 'Average', 'Pass rate', 'Graded'], points.map((p) => [p.name, fmt.pct(p.mean), fmt.pct(p.passRate), String(p.graded)])));
    return;
  }
  const withData = points.filter((p) => p.mean !== null);
  if (withData.length === 0) {
    root.replaceChildren(h('p', { class: 'chart-empty muted' }, 'The trend appears once results are recorded.'));
    return;
  }

  const W = Math.max(280, Math.round(root.clientWidth || 520));
  const H = 220;
  const m = { top: 16, right: 44, bottom: 28, left: 34 };
  const iw = W - m.left - m.right;
  const ih = H - m.top - m.bottom;
  const n = points.length;
  const x = (i: number) => m.left + (n === 1 ? iw / 2 : (i * iw) / (n - 1));
  const y = (v: number) => m.top + ((100 - v) * ih) / 100;

  const chart = svg('svg', { class: 'linechart', viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': `Class average by term: ${points.map((p) => `${p.name} ${fmt.pct(p.mean)}`).join(', ')}` });

  for (const v of [0, 25, 50, 75, 100]) {
    chart.append(svg('line', { class: v === 0 ? 'linechart__axis' : 'linechart__grid', x1: m.left, x2: W - m.right, y1: y(v), y2: y(v) }));
    chart.append(svg('text', { class: 'linechart__tick', x: m.left - 8, y: y(v) + 4, 'text-anchor': 'end' }, `${v}`));
  }
  chart.append(svg('line', { class: 'linechart__ref', x1: m.left, x2: W - m.right, y1: y(passMark), y2: y(passMark) }));
  chart.append(svg('text', { class: 'linechart__ref-label', x: W - m.right + 6, y: y(passMark) + 4 }, `Pass`));

  points.forEach((p, i) => chart.append(svg('text', { class: 'linechart__tick', x: x(i), y: H - 8, 'text-anchor': 'middle' }, p.name)));

  // Line, broken where a term has no data.
  let d = '';
  let pen = false;
  points.forEach((p, i) => {
    if (p.mean === null) return void (pen = false);
    d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.mean).toFixed(1)}`;
    pen = true;
  });
  const line = svg('path', { class: 'linechart__line', d });
  chart.append(line);

  const crosshair = svg('line', { class: 'linechart__cross', x1: 0, x2: 0, y1: m.top, y2: m.top + ih });
  chart.append(crosshair);

  points.forEach((p, i) => {
    if (p.mean !== null) chart.append(svg('circle', { class: 'linechart__dot', cx: x(i), cy: y(p.mean), r: 4 }));
  });
  const last = [...points].reverse().find((p) => p.mean !== null)!;
  const lastI = points.indexOf(last);
  chart.append(svg('text', { class: 'linechart__direct', x: x(lastI) + 8, y: y(last.mean!) - 8 }, fmt.pct(last.mean)));

  // Hit areas: one column per term, wider than the mark.
  const colW = n === 1 ? iw : iw / (n - 1);
  points.forEach((p, i) => {
    const hit = svg('rect', { class: 'linechart__hit', x: Math.max(m.left - colW / 2, x(i) - colW / 2), y: m.top, width: colW, height: ih, tabindex: 0, 'aria-label': `${p.name}: average ${fmt.pct(p.mean)}, pass rate ${fmt.pct(p.passRate)}` });
    const show = () => {
      crosshair.setAttribute('x1', String(x(i)));
      crosshair.setAttribute('x2', String(x(i)));
      chart.classList.add('is-hovering');
      showTip(hit, [[p.name, ''], ['Average', fmt.pct(p.mean)], ['Pass rate', fmt.pct(p.passRate)], ['Graded', String(p.graded)]]);
    };
    const hide = () => {
      chart.classList.remove('is-hovering');
      hideTip();
    };
    hit.addEventListener('mouseenter', show);
    hit.addEventListener('focus', show);
    hit.addEventListener('mouseleave', hide);
    hit.addEventListener('blur', hide);
    chart.append(hit);
  });

  const prev = root.querySelector('.linechart__line') as SVGPathElement | null;
  const animate = !prev && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  root.replaceChildren(chart, withData.length === 1 ? h('p', { class: 'chart-note muted' }, 'Add another term in Settings to see a trend.') : '');
  if (animate && typeof line.getTotalLength === 'function') {
    const len = line.getTotalLength();
    line.animate([{ strokeDasharray: `${len}`, strokeDashoffset: `${len}` }, { strokeDasharray: `${len}`, strokeDashoffset: '0' }], { duration: 700, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }
}
