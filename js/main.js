// Webrium - 起動・ログイン確認・ルーティング・共通フィルタ・データ読込
// ルート: #/ (横断ビュー) / #/app/<id> (アプリ別) / #/add (アプリの追加方法) / #/passkeys (パスキーの管理)
// 未ログインのあいだはログイン画面だけを出す。アプリ一覧と統計データは、ログイン後にしかサーバーが返さない。

import { normalizeApp } from './core/aggregate.js';
import {
  normalizeDataset, dateRangeOf, resolveRange, previousRange, daysBetween, monthsBetween, filterDaily,
  statsFromMonthDocs, statsFromRollups, monthlyFromDaily, applyBaseline, PERIOD_PRESETS, DAY_MODE_MAX_DAYS
} from './core/model.js';
import { h, segmented } from './ui/dom.js';
import { destroyCharts, seriesVar } from './ui/charts.js';
import { renderOverview } from './views/overview.js';
import { renderApp } from './views/app.js';
import { renderAdd } from './views/add.js';
import { renderLogin } from './views/login.js';
import { renderPasskeys, resetPasskeys } from './views/passkeys.js';
import * as auth from '/auth/auth.js'; // 認証のブラウザ側の部品 (ttic_auth が /auth/ に配る)
import { createIngest } from './ingest.js';

const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 保存できなくても動作は続ける */ } }
};

const state = {
  category: store.get('webrium_category', 'real_user'), // 'real_user' (ボット除外) | 'all'
  period: '30d', // 既定は直近30日 (読むのは index と直近 2〜3 か月分だけ)
  custom: { from: null, to: null },
  ui: {}
};
let registry = { title: 'Webrium', apps: [] };
let apps = [];
let scope = null;            // 今回の描画で使う期間と粒度 (computeScope)
const statsMemo = new Map(); // 1 回の描画の間だけ有効

const $nav = document.getElementById('nav');
const $filters = document.getElementById('filters');
const $view = document.getElementById('view');
const $shell = document.getElementById('shell');
const $gate = document.getElementById('gate');

// --- テーマ ---
function applyTheme(theme) {
  if (theme) document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
}
function currentTheme() {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'; // 既定はダーク
}
applyTheme(store.get('webrium_theme', null));

// --- データ読込 ---
// アプリ一覧と統計データは、ログイン済みのときだけ読める /private/ 以下にある
const PRIVATE = 'private/';
const privateUrl = (path) => (/^([a-z]+:)?\/\//i.test(path) ? path : PRIVATE + path.replace(/^\/+/, ''));

function registryUrl() {
  // ?registry=apps.demo.json のように、同じフォルダ内の別レジストリを指定できる
  const name = new URLSearchParams(location.search).get('registry');
  return privateUrl(name && /^[\w.-]+\.json$/.test(name) ? name : 'apps.json');
}

async function fetchJson(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (res.status === 401) requireLogin(); // セッション切れ。ログイン画面へ戻す
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function loadApp(app) {
  if (!app.data?.url) {
    app.status = 'empty';
    return;
  }
  try {
    const url = privateUrl(app.data.url);
    const json = await fetchJson(url);
    if (json.schema === 3) {
      // 長期保存ストア: index (月次) だけ先に読み、月別ファイルは必要になったら読む
      app.store = { index: json, base: url.replace(/[^/]*$/, ''), docs: new Map() };
      app.dataset = null;
    } else {
      app.dataset = normalizeDataset(json, app);
    }
    app.updated = json.last_updated || null;
    app.status = 'ok';
  } catch (err) {
    app.status = 'error';
    app.error = err.message;
  }
}

// --- ログイン ---
let gated = false;

/** ログイン画面を出す。session を渡さなければサーバーに状態を聞く。 */
async function showGate(session, error) {
  gated = true;
  $shell.hidden = true;
  $gate.hidden = false;
  destroyCharts();
  $view.replaceChildren();
  if (session === undefined) {
    try {
      session = await auth.getSession();
    } catch (err) {
      session = null;
      error = err.message;
    }
    if (session?.authenticated) return boot();
  }
  $gate.replaceChildren(renderLogin({ title: registry.title || 'Webrium', session, error, onDone: boot }));
  $gate.querySelector('input, button')?.focus();
}

function requireLogin() {
  if (!gated) showGate();
}

async function boot() {
  let session;
  try {
    session = await auth.getSession();
  } catch (err) {
    return showGate(null, err.message);
  }
  if (!session.authenticated) return showGate(session);
  gated = false;
  $gate.hidden = true;
  $gate.replaceChildren();
  $shell.hidden = false;
  resetPasskeys();

  try {
    registry = await fetchJson(registryUrl());
  } catch (err) {
    if (gated) return;
    $view.replaceChildren(h('div', { class: 'card empty-state' }, h('h3', null, 'アプリ一覧 (apps.json) を読み込めませんでした'), h('p', null, err.message)));
    return;
  }
  document.title = `${registry.title || 'Webrium'} - アクセス解析ポータル`;
  const fold = registry.apps.length > 8;
  apps = registry.apps.map((raw, i) => ({
    ...normalizeApp(raw, registry),
    // 色はレジストリの並び順で固定。9 件目以降は「その他」色にまとめる
    slot: fold && i >= 7 ? 8 : i + 1,
    folded: fold && i >= 7,
    status: 'loading',
    dataset: null,
    store: null
  }));
  render();
  await Promise.all(apps.map((app) => loadApp(app).then(render)));
}

// --- ルーティング ---
function route() {
  const hash = location.hash.replace(/^#\/?/, '');
  const [head, id] = hash.split('/');
  if (head === 'app') {
    const app = apps.find((a) => a.id === decodeURIComponent(id || ''));
    if (app) return { name: 'app', app };
  }
  if (head === 'add') return { name: 'add' };
  if (head === 'passkeys') return { name: 'passkeys' };
  return { name: 'overview' };
}

// --- 期間と粒度 ---
function spanOf(app) {
  if (app.store) return app.store.index.range?.min ? app.store.index.range : null;
  return dateRangeOf(app.dataset?.[state.category]);
}

/**
 * 表示する期間 (window) と粒度 (mode) を決める。
 * アプリ画面はそのアプリ、横断ビューは全アプリのデータ範囲が基準。
 * 400 日を超える期間は月次 (index.json のロールアップだけで描ける) に切り替える。
 */
function computeScope(r) {
  const spans = (r.name === 'app' ? [r.app] : apps).map(spanOf).filter(Boolean);
  if (!spans.length) return { min: null, max: null, picked: null, window: null, mode: 'day', viewRange: null, load: null };
  const min = spans.map((x) => x.min).sort()[0];
  const max = spans.map((x) => x.max).sort().pop();
  const picked = resolveRange(state.period, max, state.custom); // null = 全期間
  const window = picked || { from: min, to: max };
  const mode = daysBetween(window.from, window.to) > DAY_MODE_MAX_DAYS ? 'month' : 'day';
  return {
    min, max, picked, window, mode,
    // ビューが日次行を絞り込む範囲。月次モードでは集計済みの窓を渡すので絞り込み不要 (null)
    viewRange: mode === 'day' ? picked : null,
    // 日次モードで読む月別ファイルの範囲。92 日以内の期間は、前期間比のため直前の同じ長さも読む
    load: mode === 'day'
      ? { from: picked ? (daysBetween(picked.from, picked.to) <= 92 ? previousRange(picked).from : picked.from) : min, to: window.to }
      : null
  };
}

function neededMonths(app) {
  if (!app.store || scope.mode !== 'day' || !scope.load) return [];
  const have = new Set(app.store.index.months);
  return monthsBetween(scope.load.from, scope.load.to).filter((m) => have.has(m));
}

/** 足りない月別ファイルを取りに行く。取得中のものがあれば true。 */
function ensureMonths(r) {
  let pending = false;
  for (const app of r.name === 'app' ? [r.app] : apps) {
    for (const month of neededMonths(app)) {
      const cur = app.store.docs.get(month);
      if (cur === undefined) {
        app.store.docs.set(month, 'loading');
        fetchJson(`${app.store.base}${month}.json`)
          .then((doc) => app.store.docs.set(month, doc))
          .catch(() => app.store.docs.set(month, 'error'))
          .finally(render);
        pending = true;
      } else if (cur === 'loading') {
        pending = true;
      }
    }
  }
  return pending;
}

function buildStats(app) {
  const ids = app.metrics.map((m) => m.id);
  if (app.store) {
    const { index } = app.store;
    let stats = null;
    let covered = scope.window; // 組み立てた stats が含む範囲
    if (scope.mode === 'month') {
      const [from, to] = [scope.window.from.slice(0, 7), scope.window.to.slice(0, 7)];
      const rows = index[state.category].monthly.filter((m) => m.date >= from && m.date <= to);
      if (rows.length) stats = statsFromRollups(rows, ids);
      covered = { from: `${from}-01`, to: `${to}-31` }; // 月単位なので月初〜月末まで含む
    } else {
      const docs = neededMonths(app).map((m) => app.store.docs.get(m)).filter((d) => d && typeof d === 'object');
      if (docs.length) stats = statsFromMonthDocs(docs, state.category, ids);
      covered = scope.load;
    }
    return index.baseline ? applyBaseline(stats, index.baseline[state.category], index.baseline, covered, index.range.max) : stats;
  }
  const stats = app.dataset?.[state.category];
  if (!stats) return null;
  return scope.mode === 'month' ? monthlyFromDaily(stats, ids, scope.picked) : stats;
}

const ingest = createIngest({
  currentApp: () => (route().name === 'app' ? route().app : null),
  onDataset(app, dataset, source) {
    // ブラウザで取り込んだログは、その場かぎりの単一データセットとして表示する
    app.dataset = dataset;
    app.store = null;
    app.updated = dataset.last_updated;
    app.status = 'ok';
    app.source = source;
    render();
  }
});

const ctx = {
  state,
  get apps() { return apps; },
  get scope() { return scope; },
  stats(app) {
    if (!statsMemo.has(app.id)) statsMemo.set(app.id, buildStats(app));
    return statsMemo.get(app.id);
  },
  setUi(key, value) { state.ui[key] = value; render(); },
  navigate(hash) { location.hash = hash; },
  requireLogin,
  ingest
};

// --- 共通 UI ---
function renderNav(r) {
  const link = (href, active, ...children) => h('a', { href, class: `nav-link${active ? ' active' : ''}`, 'aria-current': active ? 'page' : null }, children);
  $nav.replaceChildren(
    h('a', { class: 'brand', href: '#/' },
      h('span', { class: 'brand-mark', 'aria-hidden': 'true' }, '◆'),
      h('span', null, h('strong', null, registry.title || 'Webrium'), h('small', null, 'ACCESS ANALYTICS'))),
    h('div', { class: 'nav-group' },
      link('#/', r.name === 'overview', h('span', { class: 'nav-icon', 'aria-hidden': 'true' }, '▦'), '横断ビュー')),
    h('div', { class: 'nav-group' },
      h('div', { class: 'nav-heading' }, `アプリ (${apps.length})`),
      apps.map((a) => link(`#/app/${a.id}`, r.name === 'app' && r.app === a,
        h('span', { class: 'dot', style: `background:${seriesVar(a.slot)};--tint:${seriesVar(a.slot)}` }),
        h('span', { class: 'nav-name' }, a.name),
        a.status === 'ok' ? null : h('span', { class: 'nav-state' }, a.status === 'loading' ? '…' : '未取得')))),
    h('div', { class: 'nav-group nav-foot' },
      // 集計は GitHub Actions で動くので、ここからは起動画面を開くだけ (起動には GitHub へのサインインが要る)
      /^https:\/\//.test(registry.updateUrl || '')
        ? h('a', {
          href: registry.updateUrl, target: '_blank', rel: 'noopener', class: 'nav-link',
          title: 'GitHub の実行画面を開きます。Run workflow を押すと 1 分ほどで反映されます'
        }, h('span', { class: 'nav-icon', 'aria-hidden': 'true' }, '↻'), '今すぐ更新', h('span', { class: 'nav-state', 'aria-hidden': 'true' }, '↗'))
        : null,
      link('#/add', r.name === 'add', h('span', { class: 'nav-icon', 'aria-hidden': 'true' }, '＋'), 'アプリを追加'),
      link('#/passkeys', r.name === 'passkeys', h('span', { class: 'nav-icon', 'aria-hidden': 'true' }, '⚿'), 'パスキー'),
      h('button', {
        type: 'button', class: 'nav-link',
        onclick: async () => {
          try { await auth.logout(); } catch { /* 失敗しても下で状態を確かめ直す */ }
          showGate();
        }
      }, h('span', { class: 'nav-icon', 'aria-hidden': 'true' }, '⏻'), 'ログアウト'),
      h('button', {
        type: 'button', class: 'nav-link',
        onclick: () => { const next = currentTheme() === 'dark' ? 'light' : 'dark'; store.set('webrium_theme', next); applyTheme(next); render(); }
      }, h('span', { class: 'nav-icon', 'aria-hidden': 'true' }, currentTheme() === 'dark' ? '☀' : '☾'), currentTheme() === 'dark' ? 'ライト表示' : 'ダーク表示'))
  );
}

function renderFilters(r) {
  if (isPlain(r)) {
    $filters.replaceChildren();
    $filters.hidden = true;
    return;
  }
  $filters.hidden = false;
  const { min, max, window: win, mode } = scope;

  const setPeriod = (period) => {
    state.period = period;
    if (period === 'custom') {
      state.custom.from ||= min;
      state.custom.to ||= max;
    }
    render();
  };
  const onDate = (key) => (e) => {
    if (!e.target.value) return;
    state.custom[key] = e.target.value;
    if (state.custom.from > state.custom.to) [state.custom.from, state.custom.to] = [state.custom.to, state.custom.from];
    render();
  };

  let rangeText = '';
  if (win) {
    rangeText = `${win.from} 〜 ${win.to}`;
    if (mode === 'month') rangeText += '（月単位で集計）';
    else if (r.name === 'app' && scope.picked) {
      const stats = ctx.stats(r.app);
      if (stats) rangeText += `（データ ${filterDaily(stats, scope.picked).length}日分）`;
    }
  }

  $filters.replaceChildren(...[
    h('span', { class: 'filter-label' }, '表示期間'),
    segmented(PERIOD_PRESETS, state.period, setPeriod, '表示期間'),
    state.period === 'custom'
      ? h('span', { class: 'date-range' },
          h('input', { type: 'date', class: 'input', 'aria-label': '開始日', min, max, value: state.custom.from, onchange: onDate('from') }),
          '〜',
          h('input', { type: 'date', class: 'input', 'aria-label': '終了日', min, max, value: state.custom.to, onchange: onDate('to') }))
      : null,
    h('span', { class: 'filter-range' }, rangeText),
    h('label', { class: 'switch' },
      h('input', {
        type: 'checkbox', checked: state.category === 'real_user',
        onchange: (e) => { state.category = e.target.checked ? 'real_user' : 'all'; store.set('webrium_category', state.category); render(); }
      }),
      h('span', { class: 'switch-track', 'aria-hidden': 'true' }),
      'ボット/スキャンを除外')
  ].filter(Boolean));
}

// 統計データを使わない画面 (期間のフィルタも月別ファイルの読込も要らない)
const isPlain = (r) => r.name === 'add' || r.name === 'passkeys';

function render() {
  if (gated) return;
  const r = route();
  statsMemo.clear();
  scope = computeScope(r);
  const pending = !isPlain(r) && ensureMonths(r);
  const moved = render.lastRoute !== location.hash;

  renderNav(r);
  renderFilters(r);

  // 月別ファイルの取得中は、前の表示を薄くして残す (届いたら render が再度呼ばれる)
  $view.classList.toggle('pending', pending);
  if (pending && !moved && $view.querySelector('.page')) return;

  const scroll = window.scrollY;
  destroyCharts();
  let view;
  if (pending) view = h('div', { class: 'page' }, h('p', { class: 'empty' }, 'データを読み込み中…'));
  else view = r.name === 'app' ? renderApp(ctx, r.app) : r.name === 'add' ? renderAdd(ctx) : r.name === 'passkeys' ? renderPasskeys(ctx) : renderOverview(ctx);
  $view.replaceChildren(view); // 同期で差し込む (各ビューは直後の microtask でチャートを描く)
  $view.classList.toggle('enter', moved && !pending); // 画面を移ったときだけ入場アニメーション
  window.scrollTo(0, moved ? 0 : scroll);
  if (!pending) render.lastRoute = location.hash;
}

window.addEventListener('hashchange', render);
boot();
