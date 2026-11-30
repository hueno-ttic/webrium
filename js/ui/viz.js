// Webrium - 演出つきのチャート部品 (SVG / Canvas、ライブラリなし)
// 色はすべて CSS 変数経由。データの色は --series-*、光や濃淡の飾りは --viz-* を使う。
// 値は必ず <title> (ホバー) か本文の文字でも読めるようにする。動きは prefers-reduced-motion で止める。

import { h, fmtNum, fmtPct } from './dom.js';
import { seriesVar } from './charts.js';

const NS = 'http://www.w3.org/2000/svg';
let uid = 0;

/** SVG 要素。style はオブジェクトでなく文字列で渡す (CSS 変数を使うため)。 */
function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v);
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const title = (text) => s('title', {}, text);
const f1 = (n) => Number(n).toFixed(1);

export const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// ---------------------------------------------------------------------------
// 動くもの (数字のカウントアップ・粒子) の後片付け。charts.js の destroyCharts から呼ぶ
const running = new Set();
export function stopAnimations() {
  for (const stop of running) stop();
  running.clear();
}
/** 要素が画面から外れたら止まる requestAnimationFrame ループ。 */
function loop(node, step) {
  let id = 0;
  let alive = true;
  const stop = () => { alive = false; cancelAnimationFrame(id); };
  const tick = (t) => {
    if (!alive) return;
    if (!node.isConnected && t > 1000) return stop();
    if (step(t) === false) return stop();
    id = requestAnimationFrame(tick);
  };
  id = requestAnimationFrame(tick);
  running.add(stop);
  return stop;
}

// ---------------------------------------------------------------------------
// 9. 数字のカウントアップ
// 切替ボタンなどで画面を描き直すたびに数え直すとうるさいので、同じ値は 1 回だけ動かす
const played = new Set();
export function firstTime(key) {
  if (played.has(key)) return false;
  played.add(key);
  return true;
}
/** node の文字を 0 から value まで数え上げる。format は最終表示と同じ書式。key が前と同じなら動かさない。 */
export function countUp(node, value, format = fmtNum, { duration = 1200, key } = {}) {
  node.textContent = format(value);
  if (reduceMotion() || !Number.isFinite(value) || value === 0) return node;
  if (key && !firstTime(key)) return node;
  node.textContent = format(0);
  let t0 = 0;
  loop(node, (t) => {
    t0 ||= t;
    const p = Math.min(1, (t - t0) / duration);
    node.textContent = format(value * (1 - (1 - p) ** 3));
    return p < 1;
  });
  return node;
}

/** 9. 割合 (0〜100) の円形メーター。 */
export function ringGauge(pct, { size = 64, stroke = 7, label } = {}) {
  const r = (size - stroke) / 2;
  const c = size / 2;
  const len = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, pct || 0));
  const id = `ring-${++uid}`;
  return s('svg', { viewBox: `0 0 ${size} ${size}`, class: 'ring', role: 'img', 'aria-label': label || fmtPct(v) },
    s('defs', {}, s('linearGradient', { id, x1: 0, y1: 0, x2: 1, y2: 1 },
      s('stop', { offset: 0, style: 'stop-color:var(--viz-a)' }), s('stop', { offset: 1, style: 'stop-color:var(--viz-c)' }))),
    s('circle', { cx: c, cy: c, r, fill: 'none', 'stroke-width': stroke, style: 'stroke:var(--track-strong)' }),
    s('circle', {
      cx: c, cy: c, r, fill: 'none', 'stroke-width': stroke, 'stroke-linecap': 'round', stroke: `url(#${id})`,
      'stroke-dasharray': `${f1((len * v) / 100)} ${f1(len)}`, transform: `rotate(-90 ${c} ${c})`, class: 'glow-accent'
    })
  );
}

// ---------------------------------------------------------------------------
// 2. 24 時間の円形グラフ
export function radialHours(values, { unit = 'リクエスト' } = {}) {
  const max = Math.max(...values, 0);
  if (!max) return h('p', { class: 'empty' }, 'データがありません');
  const size = 320, c = 160, r0 = 54, r1 = 138;
  const id = `rad-${++uid}`;
  const peak = values.indexOf(max);
  const P = (a, r) => `${f1(c + r * Math.cos(a))},${f1(c + r * Math.sin(a))}`;
  const svg = s('svg', { viewBox: `0 0 ${size} ${size}`, class: 'radial', role: 'img', 'aria-label': `時間帯別の${unit}。ピークは${peak}時台` },
    s('defs', {}, s('radialGradient', { id, cx: c, cy: c, r: r1, gradientUnits: 'userSpaceOnUse' },
      s('stop', { offset: r0 / r1, style: 'stop-color:var(--viz-a)' }),
      s('stop', { offset: 0.72, style: 'stop-color:var(--viz-b)' }),
      s('stop', { offset: 1, style: 'stop-color:var(--viz-c)' }))),
    [1 / 3, 2 / 3, 1].map((k) => s('circle', { cx: c, cy: c, r: r0 + (r1 - r0) * k, fill: 'none', class: 'grid-line' }))
  );
  values.forEach((v, hr) => {
    const a0 = (hr / 24) * 2 * Math.PI - Math.PI / 2 + 0.022;
    const a1 = ((hr + 1) / 24) * 2 * Math.PI - Math.PI / 2 - 0.022;
    const r = r0 + (r1 - r0) * (v / max);
    svg.append(s('path', {
      d: `M${P(a0, r0)}L${P(a0, r)}A${f1(r)},${f1(r)} 0 0 1 ${P(a1, r)}L${P(a1, r0)}A${r0},${r0} 0 0 0 ${P(a0, r0)}Z`,
      fill: `url(#${id})`, class: hr === peak ? 'radial-bar peak' : 'radial-bar'
    }, title(`${hr}時台 · ${fmtNum(v)} ${unit}`)));
  });
  [0, 6, 12, 18].forEach((hr) => {
    const a = (hr / 24) * 2 * Math.PI - Math.PI / 2;
    svg.append(s('text', { x: f1(c + (r1 + 14) * Math.cos(a)), y: f1(c + (r1 + 14) * Math.sin(a) + 4), 'text-anchor': 'middle', class: 'viz-tick' }, `${hr}時`));
  });
  svg.append(
    s('text', { x: c, y: c - 6, 'text-anchor': 'middle', class: 'viz-tick' }, 'ピーク'),
    s('text', { x: c, y: c + 20, 'text-anchor': 'middle', class: 'viz-big' }, `${peak}時台`)
  );
  return h('div', { class: 'radial-wrap' }, svg);
}

// ---------------------------------------------------------------------------
// G. 曜日 × 時間の立体棒グラフ (アイソメトリック)
const WEEK = ['月', '火', '水', '木', '金', '土', '日'];
export function isoCity(matrix, { unit = 'リクエスト' } = {}) {
  const max = Math.max(...matrix.flat(), 0);
  if (!max) return h('p', { class: 'empty' }, 'データがありません');
  const u = 26, cos = Math.cos(Math.PI / 6), k = 0.35, ox = 60, oy = 270, H = 190;
  const P = (x, y, z) => [ox + (x + y) * cos * u, oy + (x - y) * k * u - z];
  const pts = (arr) => arr.map((p) => p.map(f1).join(',')).join(' ');
  const svg = s('svg', { viewBox: '0 0 880 510', class: 'iso', role: 'img', 'aria-label': `曜日と時刻ごとの${unit}を立体の棒で表したグラフ` },
    s('polygon', { points: pts([P(0, 0, 0), P(24, 0, 0), P(24, 7, 0), P(0, 7, 0)]), class: 'iso-floor' }));
  const cells = [];
  matrix.forEach((row, d) => row.forEach((v, hr) => cells.push({ d, hr, v })));
  // 奥から手前へ描く (手前のビルが奥のビルに重なる)
  cells.sort((a, b) => a.hr - a.d - (b.hr - b.d) || b.d - a.d);
  for (const q of cells) {
    const t = q.v / max;
    const z = Math.max(1.5, t * H), x = q.hr + 0.14, y = q.d + 0.14, w = 0.72;
    const A0 = P(x, y, 0), B0 = P(x + w, y, 0), C0 = P(x + w, y + w, 0);
    const A1 = P(x, y, z), B1 = P(x + w, y, z), C1 = P(x + w, y + w, z), D1 = P(x, y + w, z);
    const top = `color-mix(in srgb, var(--viz-c) ${Math.round(t * 100)}%, var(--viz-a))`;
    svg.append(s('g', { class: t > 0.8 ? 'iso-bar hot' : 'iso-bar', style: `--top:${top}` },
      s('polygon', { points: pts([A0, B0, B1, A1]), class: 'iso-l' }),
      s('polygon', { points: pts([B0, C0, C1, B1]), class: 'iso-r' }),
      s('polygon', { points: pts([A1, B1, C1, D1]), class: 'iso-t' }),
      title(`${WEEK[q.d]}曜 ${q.hr}時台 · ${fmtNum(q.v)} ${unit}`)));
  }
  WEEK.forEach((w, d) => {
    const p = P(-0.3, d + 0.5, 0);
    svg.append(s('text', { x: f1(p[0] - 6), y: f1(p[1] + 4), 'text-anchor': 'end', class: 'viz-tick' }, w));
  });
  for (let hr = 0; hr < 24; hr += 3) {
    const p = P(hr + 0.5, -0.2, 0);
    svg.append(s('text', { x: f1(p[0] - 4), y: f1(p[1] + 18), 'text-anchor': 'middle', class: 'viz-tick' }, `${hr}時`));
  }
  return h('div', { class: 'viz-scroll' }, svg);
}

// ---------------------------------------------------------------------------
// F. バブルチャート (グループごとに円を詰める)
function pack(rows, cx, cy, scale) {
  const nodes = rows.map((r, i) => ({ ...r, i, r: Math.max(9, Math.sqrt(r.value) * scale), x: cx + Math.cos(i * 2.4) * i * 10, y: cy + Math.sin(i * 2.4) * i * 10 }));
  for (let it = 0; it < 300; it++) {
    for (const n of nodes) { n.x += (cx - n.x) * 0.02; n.y += (cy - n.y) * 0.02; }
    for (let a = 0; a < nodes.length; a++) for (let b = a + 1; b < nodes.length; b++) {
      const A = nodes[a], B = nodes[b];
      const dx = B.x - A.x, dy = B.y - A.y, d = Math.hypot(dx, dy) || 1, m = A.r + B.r + 4 - d;
      if (m > 0) { const ux = dx / d, uy = dy / d; A.x -= (ux * m) / 2; A.y -= (uy * m) / 2; B.x += (ux * m) / 2; B.y += (uy * m) / 2; }
    }
  }
  return nodes;
}
/** groups: [{title, rows:[{label, value}]}]。円の面積が値。 */
export function bubbles(groups, { limit = 7 } = {}) {
  const gs = groups.map((g) => ({ ...g, rows: g.rows.filter((r) => r.value > 0).slice(0, limit) })).filter((g) => g.rows.length);
  if (!gs.length) return h('p', { class: 'empty' }, 'データがありません');
  const W = 440 * gs.length, H = 330;
  // いちばん大きい円が、半分の幅に収まる大きさにそろえる
  const maxAll = Math.max(...gs.flatMap((g) => g.rows.map((r) => r.value)));
  const sumMax = Math.max(...gs.map((g) => g.rows.reduce((a, r) => a + r.value, 0)));
  const scale = Math.min(92 / Math.sqrt(maxAll), 150 / Math.sqrt(sumMax));
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'bubbles', role: 'img', 'aria-label': gs.map((g) => `${g.title}: ${g.rows.map((r) => `${r.label} ${fmtNum(r.value)}`).join('、')}`).join(' / ') });
  gs.forEach((g, gi) => {
    const cx = 220 + gi * 440, cy = 178;
    const total = g.rows.reduce((a, r) => a + r.value, 0);
    svg.append(s('text', { x: cx, y: 20, 'text-anchor': 'middle', class: 'viz-head' }, g.title));
    if (gi) svg.append(s('line', { x1: gi * 440, x2: gi * 440, y1: 40, y2: H - 10, class: 'grid-line' }));
    for (const n of pack(g.rows, cx, cy, scale)) {
      const fs = Math.min(14, n.r / 3.2);
      svg.append(s('g', { class: 'bubble', style: `--c:${seriesVar(n.i + 1)}` },
        s('circle', { cx: f1(n.x), cy: f1(n.y), r: f1(n.r) }),
        // 小さい円は中に文字が入らないので、下の凡例で読む
        n.r > 26
          ? [s('text', { x: f1(n.x), y: f1(n.y - 2), 'text-anchor': 'middle', class: 'bubble-name', style: `font-size:${f1(fs)}px` }, n.label),
             s('text', { x: f1(n.x), y: f1(n.y + fs + 2), 'text-anchor': 'middle', class: 'viz-tick', style: `font-size:${f1(Math.min(12, n.r / 3.8))}px` }, fmtPct((n.value / total) * 100))]
          : null,
        title(`${n.label} · ${fmtNum(n.value)} (${fmtPct((n.value / total) * 100)})`)));
    }
  });
  const legends = gs.map((g) => {
    const total = g.rows.reduce((a, r) => a + r.value, 0);
    return h('ul', { class: 'flow-legend' }, h('li', { class: 'legend-head' }, g.title), g.rows.map((r, i) =>
      h('li', null, h('span', { class: 'swatch', style: { background: seriesVar(i + 1) } }), h('span', null, r.label),
        h('span', { class: 'bl-pct' }, fmtPct((r.value / total) * 100)))));
  });
  return h('div', { class: 'flow' }, h('div', { class: 'viz-scroll' }, svg), legends);
}

// ---------------------------------------------------------------------------
// K. 粒子で流れる流入元 (Canvas)
/** rows: [{label, value}] を左に並べ、件数に比例した数の粒を右の target へ流す。 */
export function particleFlow(rows, { target = 'サイト' } = {}) {
  const src = rows.filter((r) => r.value > 0);
  if (!src.length) return h('p', { class: 'empty' }, 'データがありません');
  const total = src.reduce((a, r) => a + r.value, 0);
  const W = 1200, H = Math.max(320, src.length * 92 + 60);
  const canvas = h('canvas', { width: W, height: H, class: 'flow-canvas', role: 'img',
    'aria-label': `流入元: ${src.map((r) => `${r.label} ${fmtNum(r.value)}件`).join('、')}` });
  const legend = h('ul', { class: 'flow-legend' }, src.map((r, i) =>
    h('li', null, h('span', { class: 'swatch', style: { background: seriesVar(i + 1) } }), h('span', null, r.label),
      h('span', { class: 'bl-value' }, fmtNum(r.value)), h('span', { class: 'bl-pct' }, fmtPct((r.value / total) * 100)))));

  const ctx = canvas.getContext('2d');
  const colors = src.map((_, i) => cssVar(`--series-${(i % 8) + 1}`));
  const ys = src.map((_, i) => ((i + 1) * H) / (src.length + 1));
  const cx = W - 150, tx = cx - 70, ty = H / 2, x0 = 330;
  const clip = (t, n = 15) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
  const parts = [];
  const spawn = () => {
    let u = Math.random() * total, i = 0;
    while (i < src.length - 1 && u >= src[i].value) { u -= src[i].value; i++; }
    parts.push({ i, t: 0, sp: 0.004 + Math.random() * 0.004, o: (Math.random() - 0.5) * 22 });
  };
  const at = (p) => {
    const y0 = ys[p.i] + p.o, y3 = ty + p.o * 0.3, mt = 1 - p.t, t = p.t;
    const x = mt ** 3 * x0 + 3 * mt * mt * t * (W * 0.48) + 3 * mt * t * t * (W * 0.58) + t ** 3 * tx;
    const y = mt ** 3 * y0 + 3 * mt * mt * t * y0 + 3 * mt * t * t * y3 + t ** 3 * y3;
    return [x, y];
  };
  const font = cssVar('--font') || 'system-ui, sans-serif';
  const labels = () => {
    ctx.textAlign = 'right';
    src.forEach((r, i) => {
      ctx.fillStyle = colors[i];
      ctx.font = `600 28px ${font}`;
      ctx.fillText(clip(r.label), x0 - 24, ys[i] - 4);
      ctx.fillStyle = cssVar('--text-secondary');
      ctx.font = `24px ${font}`;
      ctx.fillText(`${fmtNum(r.value)} 件`, x0 - 24, ys[i] + 28);
    });
    const g = ctx.createRadialGradient(cx, ty, 6, cx, ty, 90);
    g.addColorStop(0, cssVar('--viz-c'));
    g.addColorStop(1, 'transparent');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, ty, 90, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = cssVar('--text-primary');
    ctx.textAlign = 'center';
    // 名前が長くても右端からはみ出さない大きさにする
    let size = 28;
    ctx.font = `700 ${size}px ${font}`;
    while (size > 14 && ctx.measureText(target).width > 270) { size -= 2; ctx.font = `700 ${size}px ${font}`; }
    ctx.fillText(target, cx, ty + size / 3);
  };
  const dot = (p) => {
    const [x, y] = at(p);
    ctx.fillStyle = colors[p.i];
    ctx.beginPath(); ctx.arc(x, y, 2.6, 0, Math.PI * 2); ctx.fill();
  };
  const bg = () => cssVar('--surface-1') || '#000';

  if (reduceMotion()) {
    for (let k = 0; k < 600; k++) { spawn(); parts[parts.length - 1].t = Math.random(); }
    ctx.fillStyle = bg(); ctx.fillRect(0, 0, W, H);
    parts.forEach(dot);
    labels();
  } else {
    for (let k = 0; k < 150; k++) { spawn(); parts[parts.length - 1].t = Math.random(); }
    loop(canvas, () => {
      // 前の画面を少しだけ残して、粒に尾を引かせる
      ctx.globalAlpha = 0.3; ctx.fillStyle = bg(); ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
      for (let k = 0; k < 6; k++) spawn();
      ctx.shadowBlur = 10;
      for (let j = parts.length - 1; j >= 0; j--) {
        const p = parts[j];
        p.t += p.sp;
        if (p.t >= 1) { parts.splice(j, 1); continue; }
        ctx.shadowColor = colors[p.i];
        dot(p);
      }
      ctx.shadowBlur = 0;
      labels();
    });
  }
  return h('div', { class: 'flow' }, canvas, legend);
}

// ---------------------------------------------------------------------------
// 4. ファネル / P. 100 人に置き換えると
/** steps: [{label, value}]。先頭を 100% として、各段の幅と前の段からの移行率を出す。 */
export function funnel(steps) {
  const base = steps[0]?.value || 0;
  if (!base) return h('p', { class: 'empty' }, 'データがありません');
  return h('ol', { class: 'funnel' }, steps.map((st, i) => {
    const rate = i && steps[i - 1].value ? (st.value / steps[i - 1].value) * 100 : null;
    return h('li', { class: 'funnel-step' },
      h('span', { class: 'funnel-label' }, st.label),
      h('span', { class: 'funnel-track' },
        h('span', { class: 'funnel-bar', style: `width:${Math.max(18, Math.min(100, (st.value / base) * 100))}%;--o:${1 - i * 0.12}` },
          h('span', { class: 'funnel-value' }, fmtNum(st.value)),
          rate !== null ? h('span', { class: 'funnel-rate', title: '1 つ前の段からの移行率' }, fmtPct(rate)) : null)));
  }));
}

const PERSON = (cls) => s('svg', { viewBox: '0 0 13 18', class: cls, 'aria-hidden': 'true' },
  s('circle', { cx: 6.5, cy: 3.6, r: 3.2 }), s('path', { d: 'M1 17V10.5Q1 7.5 4 7.5H9Q12 7.5 12 10.5V17Z' }));
export function people(steps) {
  const base = steps[0]?.value || 0;
  if (!base) return h('p', { class: 'empty' }, 'データがありません');
  return h('div', { class: 'people' }, steps.map((st, i) => {
    const exact = (st.value / base) * 100;
    const n = Math.min(100, Math.round(exact));
    return h('div', { class: 'people-row', style: `--c:${seriesVar(i + 1)}` },
      h('span', { class: 'people-label' }, st.label),
      h('span', { class: 'people-icons', role: 'img', 'aria-label': `100 人中 ${n} 人` },
        Array.from({ length: 100 }, (_, k) => PERSON(k < n ? 'on' : 'off'))),
      h('span', { class: 'people-n', title: `${fmtNum(st.value)} 件 (${exact.toFixed(1)} 人)` }, String(n), h('small', null, ' 人')));
  }));
}

// ---------------------------------------------------------------------------
// C. クリア率のゲージ (下に分布の小さな山)
/** items: [{label, win, total, dist: number[], slot}] */
export function gauges(items) {
  if (!items.some((it) => it.total > 0)) return h('p', { class: 'empty' }, 'データがありません');
  return h('div', { class: 'gauges' }, items.map((it) => {
    const rate = it.total ? it.win / it.total : 0;
    const R = 46, len = Math.PI * 1.5 * R;
    const pt = (a) => `${f1(60 + R * Math.cos(a))},${f1(60 + R * Math.sin(a))}`;
    const arc = `M${pt(Math.PI * 0.75)}A${R},${R} 0 1 1 ${pt(Math.PI * 0.25)}`;
    const dist = it.dist || [];
    const dm = Math.max(...dist, 0);
    const spark = dm
      ? s('svg', { viewBox: '0 0 100 28', preserveAspectRatio: 'none', class: 'gauge-dist', 'aria-hidden': 'true' },
          s('path', { d: `M0,28L${dist.map((v, i) => `${f1((i / Math.max(1, dist.length - 1)) * 100)},${f1(27 - (v / dm) * 24)}`).join('L')}L100,28Z`, class: 'gauge-dist-fill' }))
      : null;
    return h('div', { class: 'gauge', style: `--c:${seriesVar(it.slot || 1)}` },
      s('svg', { viewBox: '0 0 120 112', role: 'img', 'aria-label': `${it.label} のクリア率 ${fmtPct(rate * 100)}` },
        s('path', { d: arc, class: 'gauge-track' }),
        s('path', { d: arc, class: 'gauge-arc', 'stroke-dasharray': `${f1(len * rate)} ${f1(len)}` }),
        s('text', { x: 60, y: 64, 'text-anchor': 'middle', class: 'viz-big' }, fmtPct(rate * 100)),
        s('text', { x: 60, y: 82, 'text-anchor': 'middle', class: 'viz-tick' }, 'クリア率')),
      spark,
      h('div', { class: 'gauge-name' }, it.label),
      h('div', { class: 'gauge-sub' }, `${fmtNum(it.win)} / ${fmtNum(it.total)}`));
  }));
}

// ---------------------------------------------------------------------------
// D. バタフライチャート (左右に割合で伸ばす)
/** keys: [{key, label}], left/right: {label, values, slot} */
export function butterfly(keys, left, right) {
  const sum = (v) => keys.reduce((a, k) => a + (v[k.key] || 0), 0);
  const ls = sum(left.values), rs = sum(right.values);
  if (!ls && !rs) return h('p', { class: 'empty' }, 'データがありません');
  const share = (v, total, k) => (total ? (v[k] || 0) / total : 0);
  const mx = Math.max(...keys.map((k) => Math.max(share(left.values, ls, k.key), share(right.values, rs, k.key))), 0.0001);
  const mid = 340, half = 230, gap = 50, bh = 20, row = 26, top = 34;
  const H = top + keys.length * row + 6;
  const svg = s('svg', { viewBox: `0 0 680 ${H}`, class: 'butterfly', role: 'img', 'aria-label': `${left.label}と${right.label}の分布の比較` },
    s('text', { x: mid - gap, y: 16, 'text-anchor': 'end', class: 'viz-head', style: `fill:${seriesVar(left.slot || 1)}` }, `${left.label} (${fmtNum(ls)})`),
    s('text', { x: mid + gap, y: 16, class: 'viz-head', style: `fill:${seriesVar(right.slot || 2)}` }, `${right.label} (${fmtNum(rs)})`));
  keys.forEach((k, i) => {
    const y = top + i * row;
    const a = share(left.values, ls, k.key), b = share(right.values, rs, k.key);
    const wa = (a / mx) * (half - gap), wb = (b / mx) * (half - gap);
    svg.append(
      s('rect', { x: f1(mid - gap - wa), y, width: f1(wa), height: bh, rx: 4, class: 'bf-bar', style: `--c:${seriesVar(left.slot || 1)}` },
        title(`${left.label} · ${k.label} · ${fmtNum(left.values[k.key] || 0)} (${fmtPct(a * 100)})`)),
      s('rect', { x: mid + gap, y, width: f1(wb), height: bh, rx: 4, class: 'bf-bar', style: `--c:${seriesVar(right.slot || 2)}` },
        title(`${right.label} · ${k.label} · ${fmtNum(right.values[k.key] || 0)} (${fmtPct(b * 100)})`)),
      s('text', { x: mid, y: y + bh / 2 + 4, 'text-anchor': 'middle', class: 'viz-tick' }, k.label),
      s('text', { x: f1(mid - gap - wa - 6), y: y + bh / 2 + 4, 'text-anchor': 'end', class: 'viz-tick' }, fmtPct(a * 100)),
      s('text', { x: f1(mid + gap + wb + 6), y: y + bh / 2 + 4, class: 'viz-tick' }, fmtPct(b * 100)));
  });
  return h('div', { class: 'viz-scroll' }, svg);
}

// ---------------------------------------------------------------------------
// J. レーダーチャート
/** axes: [{label}], series: [{label, slot, values: number[] (各軸の生の値)}]。軸ごとに最大を 100% にする。 */
export function radar(axes, series) {
  if (!series.some((sr) => sr.values.some((v) => v > 0))) return h('p', { class: 'empty' }, 'データがありません');
  const cx = 190, cy = 160, R = 112;
  const max = axes.map((_, i) => Math.max(...series.map((sr) => sr.values[i] || 0)) || 1);
  const ang = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / axes.length;
  const pt = (i, r) => `${f1(cx + r * Math.cos(ang(i)))},${f1(cy + r * Math.sin(ang(i)))}`;
  const svg = s('svg', { viewBox: '0 0 380 320', class: 'radar', role: 'img', 'aria-label': `${axes.map((a) => a.label).join('・')}の比較` },
    [0.25, 0.5, 0.75, 1].map((k) => s('polygon', { points: axes.map((_, i) => pt(i, R * k)).join(' '), class: 'grid-line', fill: 'none' })),
    axes.map((a, i) => {
      const x = cx + (R + 18) * Math.cos(ang(i));
      const y = cy + (R + 18) * Math.sin(ang(i));
      return [s('line', { x1: cx, y1: cy, x2: f1(cx + R * Math.cos(ang(i))), y2: f1(cy + R * Math.sin(ang(i))), class: 'grid-line' }),
        s('text', { x: f1(x), y: f1(y + 4), 'text-anchor': Math.abs(x - cx) < 5 ? 'middle' : x > cx ? 'start' : 'end', class: 'viz-tick' }, a.label)];
    }),
    series.map((sr) => s('polygon', { points: sr.values.map((v, i) => pt(i, (R * (v || 0)) / max[i])).join(' '), class: 'radar-area', style: `--c:${seriesVar(sr.slot || 1)}` },
      title(`${sr.label}: ${axes.map((a, i) => `${a.label} ${a.format ? a.format(sr.values[i]) : fmtNum(sr.values[i])}`).join(' / ')}`))));
  const table = h('table', { class: 'data-table compact' },
    h('thead', null, h('tr', null, h('th', null, ''), axes.map((a) => h('th', { class: 'num' }, a.label)))),
    h('tbody', null, series.map((sr) => h('tr', null,
      h('td', null, h('span', { class: 'swatch', style: { background: seriesVar(sr.slot || 1) } }), sr.label),
      sr.values.map((v, i) => h('td', { class: 'num' }, axes[i].format ? axes[i].format(v) : fmtNum(v)))))));
  return h('div', { class: 'radar-wrap' }, svg, h('div', { class: 'table-wrap' }, table));
}

// ---------------------------------------------------------------------------
// R. 区間バー (度数分布から分位点を求める)
/**
 * bins: [{ub, count}] (ub = その区分の上限。最後の「超」は ub = Infinity)。
 * 区分の中は一様に散らばっているとみなして、累積から分位点を線形補間する。
 */
export function quantileFromBins(bins, p) {
  const total = bins.reduce((a, b) => a + b.count, 0);
  if (!total) return 0;
  let acc = 0, prev = 0;
  for (const b of bins) {
    if (acc + b.count >= p * total) {
      if (!Number.isFinite(b.ub)) return prev;
      return prev + (b.ub - prev) * ((p * total - acc) / (b.count || 1));
    }
    acc += b.count;
    if (Number.isFinite(b.ub)) prev = b.ub;
  }
  return prev;
}
/** items: [{label, slot, bins}] */
export function rangeBars(items, { format = (v) => `${Math.round(v)}`, steps } = {}) {
  const rows = items.map((it) => ({ ...it, q: [0.1, 0.25, 0.5, 0.75, 0.9].map((p) => quantileFromBins(it.bins, p)), n: it.bins.reduce((a, b) => a + b.count, 0) }))
    .filter((r) => r.n > 0);
  if (!rows.length) return h('p', { class: 'empty' }, 'データがありません');
  const maxV = Math.max(...rows.map((r) => r.q[4])) * 1.08 || 1;
  const x0 = 110, x1 = 540, row = 56, top = 36;
  const X = (v) => x0 + ((x1 - x0) * Math.min(v, maxV)) / maxV;
  const H = top + rows.length * row + 26;
  const step = steps ? steps.find((v) => v >= maxV / 6) || steps[steps.length - 1] : niceStep(maxV / 5);
  const svg = s('svg', { viewBox: `0 0 560 ${H}`, class: 'ranges', role: 'img', 'aria-label': rows.map((r) => `${r.label} 中央値 ${format(r.q[2])}`).join('、') });
  for (let v = 0; v <= maxV; v += step) {
    svg.append(s('line', { x1: f1(X(v)), x2: f1(X(v)), y1: 14, y2: H - 30, class: 'grid-line' }),
      s('text', { x: f1(X(v)), y: H - 12, 'text-anchor': 'middle', class: 'viz-tick' }, format(v)));
  }
  rows.forEach((r, i) => {
    const y = top + i * row + 10;
    svg.append(s('g', { class: 'range', style: `--c:${seriesVar(r.slot || 1)}` },
      s('text', { x: x0 - 14, y: y + 5, 'text-anchor': 'end', class: 'viz-head' }, r.label),
      s('line', { x1: f1(X(r.q[0])), x2: f1(X(r.q[4])), y1: y, y2: y, class: 'range-whisker' }),
      s('rect', { x: f1(X(r.q[1])), y: y - 10, width: f1(Math.max(4, X(r.q[3]) - X(r.q[1]))), height: 20, rx: 10, class: 'range-box' }),
      s('circle', { cx: f1(X(r.q[2])), cy: y, r: 5.5, class: 'range-median' }),
      s('text', { x: f1(X(r.q[2])), y: y - 16, 'text-anchor': 'middle', class: 'viz-tick strong' }, `中央値 ${format(r.q[2])}`),
      title(`${r.label} · 10%: ${format(r.q[0])} / 25%: ${format(r.q[1])} / 中央値: ${format(r.q[2])} / 75%: ${format(r.q[3])} / 90%: ${format(r.q[4])} (${fmtNum(r.n)} 件)`)));
  });
  return h('div', { class: 'viz-scroll' }, svg);
}
function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 3, 5, 10].map((m) => m * p).find((v) => v >= raw) || 10 * p;
}

// ---------------------------------------------------------------------------
// H. 電光掲示板 (パタパタめくれる数字)
/** items: [{label, value, slot, href?}] */
export function flapBoard(items, { key } = {}) {
  const animate = !reduceMotion() && (!key || firstTime(key));
  return h('div', { class: 'flap-board' }, items.map((it, j) => {
    const text = fmtNum(it.value);
    const digits = [...text].map((ch, i) => (/\d/.test(ch)
      ? h('span', { class: `flap-digit${animate ? ' flip' : ''}`, style: `animation-delay:${(j * 0.12 + i * 0.07).toFixed(2)}s` }, ch)
      : h('span', { class: 'flap-sep' }, ch)));
    const body = [
      h('div', { class: 'flap-label' }, it.slot ? h('span', { class: 'dot', style: { background: seriesVar(it.slot) } }) : null, it.label),
      h('div', { class: 'flap-digits', 'aria-label': `${it.label} ${text}` }, digits),
      it.sub ? h('div', { class: 'flap-sub' }, it.sub) : null
    ];
    return it.href ? h('a', { class: 'flap', href: it.href }, body) : h('div', { class: 'flap' }, body);
  }));
}
