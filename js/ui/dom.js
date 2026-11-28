// Webrium - DOM / 書式ヘルパー
// ログ由来の文字列 (パス・リファラ等) は外部入力なので、必ず textContent 経由で描画する。

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const nf = new Intl.NumberFormat('ja-JP');
const compact = new Intl.NumberFormat('ja-JP', { notation: 'compact', maximumFractionDigits: 1 });

export const fmtNum = (n) => nf.format(Math.round(n || 0));
export const fmtCompact = (n) => compact.format(n || 0);
export const fmtPct = (n, digits = 1) => `${(n || 0).toFixed(digits)}%`;
export const fmtMs = (n) => `${(n || 0).toFixed(1)} ms`;

export function fmtBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${parseFloat((bytes / 1024 ** i).toFixed(2))} ${units[i]}`;
}

export function fmtDateTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '-' : d.toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' });
}

/** 前期間比。prev が 0 / 不明なら null。 */
export function deltaPct(cur, prev) {
  if (prev === null || prev === undefined || !prev) return null;
  return ((cur - prev) / prev) * 100;
}

/** 前期間比の表示。増減は矢印と符号で示し、色だけに頼らない。 */
export function deltaBadge(pct, label = '前期間比') {
  if (pct === null || pct === undefined) return null;
  const dir = pct > 0.05 ? 'up' : pct < -0.05 ? 'down' : 'flat';
  const arrow = dir === 'up' ? '▲' : dir === 'down' ? '▼' : '→';
  const sign = pct > 0 ? '+' : '';
  return h('span', { class: `delta delta-${dir}`, title: label }, `${arrow} ${sign}${pct.toFixed(1)}%`);
}

/** セグメント切替ボタン群。 */
export function segmented(options, active, onChange, label) {
  return h('div', { class: 'seg', role: 'group', 'aria-label': label || null },
    options.map((o) =>
      h('button', {
        type: 'button',
        class: `seg-btn${o.id === active ? ' active' : ''}`,
        'aria-pressed': o.id === active ? 'true' : 'false',
        onclick: () => { if (o.id !== active) onChange(o.id); }
      }, o.label)
    )
  );
}

/** カード (タイトル + 補足 + 右上の操作 + 本文)。 */
export function card({ title, subtitle, actions, note, cls = '' }, ...body) {
  return h('section', { class: `card ${cls}` },
    h('header', { class: 'card-head' },
      h('div', { class: 'card-titles' },
        h('h3', null, title),
        subtitle ? h('p', { class: 'card-sub' }, subtitle) : null
      ),
      actions ? h('div', { class: 'card-actions' }, actions) : null
    ),
    body,
    note ? h('p', { class: 'card-note' }, note) : null
  );
}

export function downloadText(filename, text, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
