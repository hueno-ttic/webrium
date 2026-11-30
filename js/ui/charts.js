// Webrium - チャート部品
// 折れ線/棒は Chart.js、比率や内訳は HTML のバーリスト (値と割合を常に文字で併記) で描く。
/* global Chart */

import { h, fmtNum, fmtPct } from './dom.js';
import { stopAnimations, countUp, ringGauge } from './viz.js';

let uid = 0;

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** 系列色。スロット順は固定 (色は順位ではなくエンティティに紐づく)。 */
export const SERIES_SLOTS = 8;
export const seriesVar = (slot) => `var(--series-${((slot - 1) % SERIES_SLOTS) + 1})`;
const seriesHex = (slot) => cssVar(`--series-${((slot - 1) % SERIES_SLOTS) + 1}`);

/** #rrggbb -> rgba()。 */
function alpha(hex, a) {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** プロット領域の上から下へ薄くなる塗り。レイアウト確定前 (chartArea 無し) は単色を返す。 */
function fade(hex, from, to) {
  return (context) => {
    const { chart } = context;
    if (!chart.chartArea) return alpha(hex, from);
    const g = chart.ctx.createLinearGradient(0, chart.chartArea.top, 0, chart.chartArea.bottom);
    g.addColorStop(0, alpha(hex, from));
    g.addColorStop(1, alpha(hex, to));
    return g;
  };
}

// 線に系列色の光彩を付ける (装飾のみ)
const glow = {
  id: 'glow',
  beforeDatasetDraw(chart, args) {
    if (chart.config.type !== 'line') return;
    const { ctx } = chart;
    ctx.save();
    ctx.shadowColor = alpha(chart.data.datasets[args.index].borderColor, 0.55);
    ctx.shadowBlur = 10;
  },
  afterDatasetDraw(chart) {
    if (chart.config.type === 'line') chart.ctx.restore();
  }
};

const live = new Set();

/** ビュー切替・再描画の前に呼ぶ。 */
export function destroyCharts() {
  for (const c of live) c.destroy();
  live.clear();
  stopAnimations();
}

// ホバー位置の縦ガイド線
const crosshair = {
  id: 'crosshair',
  afterDatasetsDraw(chart) {
    const active = chart.tooltip?.getActiveElements?.() || [];
    if (!active.length || chart.config.type !== 'line') return;
    const { ctx, chartArea } = chart;
    const x = active[0].element.x;
    ctx.save();
    ctx.strokeStyle = cssVar('--axis');
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, chartArea.top);
    ctx.lineTo(x, chartArea.bottom);
    ctx.stroke();
    ctx.restore();
  }
};

function baseOptions({ yFormat, yTitle, stacked, legend, maxTicks = 12, tooltipTotal }) {
  const muted = cssVar('--text-muted');
  const grid = cssVar('--grid');
  const font = { family: cssVar('--font') || 'system-ui, sans-serif', size: 11 };
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: {
        display: legend,
        position: 'top',
        align: 'start',
        labels: { color: cssVar('--text-secondary'), font, boxWidth: 10, boxHeight: 10, usePointStyle: true, pointStyle: 'rectRounded', padding: 14 }
      },
      tooltip: {
        backgroundColor: cssVar('--tooltip-bg'),
        titleColor: cssVar('--tooltip-text'),
        bodyColor: cssVar('--tooltip-text'),
        footerColor: cssVar('--tooltip-text'),
        titleFont: { ...font, weight: '600' },
        bodyFont: font,
        footerFont: { ...font, weight: '600' },
        borderColor: cssVar('--border-strong'),
        borderWidth: 1,
        padding: 12,
        cornerRadius: 10,
        boxPadding: 4,
        usePointStyle: true,
        callbacks: {
          label: (item) => ` ${item.dataset.label}: ${(yFormat || fmtNum)(item.parsed.y)}`,
          footer: tooltipTotal
            ? (items) => `合計: ${(yFormat || fmtNum)(items.reduce((a, i) => a + (i.parsed.y || 0), 0))}`
            : undefined
        }
      }
    },
    scales: {
      x: {
        stacked,
        grid: { display: false },
        border: { color: cssVar('--axis') },
        ticks: { color: muted, font, autoSkip: true, maxTicksLimit: maxTicks, maxRotation: 0 }
      },
      y: {
        stacked,
        beginAtZero: true,
        grid: { color: grid },
        border: { display: false },
        title: { display: Boolean(yTitle), text: yTitle, color: muted, font },
        ticks: { color: muted, font, precision: 0, callback: (v) => (yFormat ? yFormat(v) : fmtNum(v)) }
      }
    }
  };
}

function mount(canvas, config, label) {
  canvas.setAttribute('role', 'img');
  if (label) canvas.setAttribute('aria-label', label);
  const chart = new Chart(canvas, config);
  live.add(chart);
  return chart;
}

/** 折れ線。series: [{label, slot, data}] — すべて同じ単位・同じ y 軸で描く。 */
export function lineChart(canvas, { labels, series, yFormat, yTitle, label }) {
  const dense = labels.length > 60;
  return mount(canvas, {
    type: 'line',
    data: {
      labels,
      datasets: series.map((s) => {
        const color = seriesHex(s.slot);
        return {
          label: s.label,
          data: s.data,
          borderColor: color,
          backgroundColor: fade(color, series.length > 2 ? 0.14 : 0.26, 0),
          pointBackgroundColor: color,
          borderWidth: 2,
          tension: 0.3,
          pointRadius: dense ? 0 : 3,
          pointHoverRadius: 5,
          pointHoverBorderWidth: 2,
          pointHoverBorderColor: cssVar('--surface-1'),
          fill: true
        };
      })
    },
    options: baseOptions({ yFormat, yTitle, legend: series.length > 1, maxTicks: dense ? 10 : 16 }),
    plugins: [glow, crosshair]
  }, label);
}

/** 縦棒。series が複数なら積み上げ。 */
export function barChart(canvas, { labels, series, yFormat, yTitle, label, stacked = series.length > 1, maxTicks = 12 }) {
  const surface = cssVar('--surface-1');
  return mount(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: series.map((s) => ({
        label: s.label,
        data: s.data,
        backgroundColor: stacked ? seriesHex(s.slot) : fade(seriesHex(s.slot), 1, 0.35),
        hoverBackgroundColor: seriesHex(s.slot),
        borderColor: surface,
        borderWidth: stacked ? { top: 1, right: 0, bottom: 0, left: 0 } : 0,
        borderRadius: stacked ? 0 : { topLeft: 5, topRight: 5 },
        maxBarThickness: 28,
        categoryPercentage: 0.8,
        barPercentage: 0.9
      }))
    },
    options: baseOptions({ yFormat, yTitle, stacked, legend: series.length > 1, maxTicks, tooltipTotal: stacked && series.length > 1 })
  }, label);
}

export function chartBox(height = 300) {
  const canvas = h('canvas');
  const box = h('div', { class: 'chart-box', style: { height: `${height}px` } }, canvas);
  return { box, canvas };
}

/**
 * 横棒リスト。行ごとに ラベル / バー / 値 / 割合 を出すので、それ自体が表の役割も持つ。
 * rows: [{label, value, slot?}]。slot 指定が無ければ単色 (系列 1)。
 */
export function barList(rows, { limit = 10, format = fmtNum, slot = 1, total, scaleMax, emptyText = 'データがありません', expandable = true } = {}) {
  if (!rows.length) return h('p', { class: 'empty' }, emptyText);
  const sum = total ?? rows.reduce((a, r) => a + r.value, 0);
  // scaleMax: 棒の長さの基準 (100% にあたる値)。省略時はいちばん大きい行
  const max = scaleMax ?? Math.max(...rows.map((r) => r.value), 1);

  const row = (r) =>
    h('li', { class: 'bl-row' },
      h('span', { class: 'bl-label', title: r.label }, r.label),
      h('span', { class: 'bl-track' },
        h('span', { class: 'bl-fill', style: `width:${Math.min(Math.max((r.value / max) * 100, r.value > 0 ? 0.8 : 0), 100)}%;--c:${seriesVar(r.slot || slot)};background-color:var(--c)` })
      ),
      h('span', { class: 'bl-value' }, format(r.value)),
      h('span', { class: 'bl-pct' }, fmtPct(sum > 0 ? (r.value / sum) * 100 : 0))
    );

  const list = h('ul', { class: 'barlist' }, rows.slice(0, limit).map(row));
  if (!expandable || rows.length <= limit) return list;

  let open = false;
  const btn = h('button', { type: 'button', class: 'link-btn' }, `すべて表示 (${rows.length}件)`);
  btn.addEventListener('click', () => {
    open = !open;
    list.replaceChildren(...(open ? rows : rows.slice(0, limit)).map(row));
    btn.textContent = open ? `上位${limit}件に戻す` : `すべて表示 (${rows.length}件)`;
  });
  return h('div', null, list, btn);
}

/**
 * 構成比バー (全体 = 100%) と凡例。segments: [{label, value, slot}]。
 * 2 分割の比率はドーナツではなく、主指標の数値 + このバーで見せる。
 */
export function shareBar(segments, { format = fmtNum, headline } = {}) {
  const total = segments.reduce((a, s) => a + s.value, 0);
  if (total <= 0) return h('p', { class: 'empty' }, 'データがありません');
  return h('div', { class: 'share' },
    headline ? h('div', { class: 'share-headline' }, h('span', { class: 'share-value' }, headline.value), h('span', { class: 'share-label' }, headline.label)) : null,
    h('div', { class: 'share-bar', role: 'img', 'aria-label': segments.map((s) => `${s.label} ${fmtPct((s.value / total) * 100)}`).join('、') },
      segments.filter((s) => s.value > 0).map((s) =>
        h('span', { class: 'share-seg', title: `${s.label}: ${format(s.value)} (${fmtPct((s.value / total) * 100)})`, style: `flex-grow:${s.value};background-color:${seriesVar(s.slot)}` })
      )
    ),
    h('ul', { class: 'share-legend' },
      segments.map((s) =>
        h('li', null,
          h('span', { class: 'swatch', style: { background: seriesVar(s.slot) } }),
          h('span', { class: 'share-name' }, s.label),
          h('span', { class: 'bl-value' }, format(s.value)),
          h('span', { class: 'bl-pct' }, fmtPct((s.value / total) * 100))
        )
      )
    )
  );
}

/** スパークライン (軸なしの傾向線)。area=true で下側を薄く塗る。 */
export function sparkline(values, slot, { width = 220, height = 44, area = true } = {}) {
  const ns = 'http://www.w3.org/2000/svg';
  const el = (name, attrs) => {
    const node = document.createElementNS(ns, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  const svg = el('svg', { viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', class: 'spark', 'aria-hidden': 'true' });
  if (values.length < 2) return svg;
  const max = Math.max(...values, 1);
  const pad = 3;
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * width;
    const y = height - pad - (v / max) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const color = seriesVar(slot);
  if (area) {
    const id = `spark-${++uid}`;
    const grad = el('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 });
    grad.append(el('stop', { offset: '0', 'stop-color': color, 'stop-opacity': '0.34' }), el('stop', { offset: '1', 'stop-color': color, 'stop-opacity': '0' }));
    const defs = el('defs', {});
    defs.append(grad);
    svg.append(defs, el('polygon', { points: `0,${height} ${pts.join(' ')} ${width},${height}`, fill: `url(#${id})` }));
  }
  svg.append(el('polyline', {
    points: pts.join(' '), fill: 'none', stroke: color, 'stroke-width': '2', 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke',
    class: 'spark-line', style: `--c:${color}`
  }));
  return svg;
}

/**
 * KPI タイル。spark (数値の配列) を渡すと、期間内の推移を下端に敷く。
 * num + format を渡すと、表示時に 0 から数え上げる (value は無視)。ring (0〜100) を渡すと円形メーターを添える。
 */
export function kpiTile({ label, value, num, format, hint, delta, spark, slot = 1, ring }) {
  const valueEl = h('div', { class: 'kpi-value' }, value);
  if (Number.isFinite(num)) countUp(valueEl, num, format || fmtNum, { key: `${label}|${num}` });
  return h('div', { class: `kpi${ring !== undefined ? ' kpi-ring' : ''}` },
    h('div', { class: 'kpi-label' }, label),
    ring !== undefined
      ? h('div', { class: 'kpi-ring-row' }, valueEl, ringGauge(ring, { size: 54, stroke: 6, label: `${label} ${fmtPct(ring)}` }))
      : valueEl,
    h('div', { class: 'kpi-foot' }, delta || null, hint ? h('span', { class: 'kpi-hint' }, hint) : null),
    spark && spark.length > 1 ? h('div', { class: 'kpi-spark' }, sparkline(spark, slot, { height: 38 })) : null
  );
}
