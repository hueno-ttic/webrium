// Webrium - 横断ビュー (全アプリの比較・合算)

import { pvMetricOf } from '../core/aggregate.js';
import { filterDaily, summaryFor, previousSummaryFor, dimFor, hourOfDayFor, shiftDate, monthsBetween } from '../core/model.js';
import { h, card, segmented, fmtNum, fmtBytes, fmtPct, fmtMs, fmtDateTime, deltaPct, deltaBadge } from '../ui/dom.js';
import { lineChart, barChart, chartBox, barList, shareBar, sparkline, seriesVar, kpiTile } from '../ui/charts.js';
import { flapBoard } from '../ui/viz.js';

// アプリ間で共通に比較できる指標
const COMPARE = [
  { id: 'pv', label: 'PV', day: (d, app) => d.metrics?.[pvMetricOf(app).id] || 0, sum: (s, app) => s.metrics[pvMetricOf(app).id] || 0, format: fmtNum },
  { id: 'uu', label: 'UU', day: (d) => d.uus, sum: (s) => s.uus, format: fmtNum },
  { id: 'requests', label: 'リクエスト数', day: (d) => d.requests, sum: (s) => s.requests, format: fmtNum },
  { id: 'bytes', label: '転送量', day: (d) => d.bytes, sum: (s) => s.bytes, format: fmtBytes }
];

const DEVICE_ORDER = ['Mobile', 'Desktop', 'Tablet'];

function dateList(from, to) {
  const out = [];
  for (let d = from; d <= to; d = shiftDate(d, 1)) out.push(d);
  return out;
}

/** 9 個目以降のアプリ (app.folded) は色を増やさず「その他」1 系列にまとめる。 */
function foldSeries(series) {
  const keep = series.filter((s) => !s.folded);
  const rest = series.filter((s) => s.folded);
  if (!rest.length) return keep;
  return [...keep, { label: `その他 (${rest.length}件)`, slot: 8, data: rest[0].data.map((_, i) => rest.reduce((a, s) => a + (s.data[i] || 0), 0)) }];
}

/** 掲示板の見出し用。全アプリで PV の名前がそろっていればその名前、違えば「ページビュー」。 */
function pvLabel(rows) {
  const names = new Set(rows.map((r) => pvMetricOf(r.app).short || 'PV'));
  return names.size === 1 ? [...names][0] : 'ページビュー';
}

function appCard(ctx, row) {
  const { app, summary, prev, daily } = row;
  const tint = `--tint:${seriesVar(app.slot)}`;
  const headDot = h('span', { class: 'dot', style: { background: seriesVar(app.slot) } });
  if (!summary) {
    return h('a', { class: 'app-card muted', href: `#/app/${app.id}`, style: tint },
      h('div', { class: 'app-card-head' }, headDot, h('strong', null, app.name)),
      h('p', { class: 'card-sub' }, app.status === 'loading' ? '読み込み中…' : 'データ未取得 — 開いてログを読み込めます')
    );
  }
  const pv = pvMetricOf(app);
  const others = app.metrics.filter((m) => m.id !== pv.id).slice(0, 2);
  return h('a', { class: 'app-card', href: `#/app/${app.id}`, style: tint },
    h('div', { class: 'app-card-head' },
      headDot,
      h('strong', null, app.name),
      app.demo ? h('span', { class: 'tag' }, 'デモ') : null,
      h('span', { class: 'app-card-go' }, '詳細 →')
    ),
    h('div', { class: 'app-card-main' },
      h('span', { class: 'app-card-value' }, fmtNum(summary.metrics[pv.id])),
      h('span', { class: 'app-card-unit' }, pv.short),
      prev ? deltaBadge(deltaPct(summary.metrics[pv.id], prev.metrics[pv.id])) : null
    ),
    h('dl', { class: 'app-card-stats' },
      h('div', null, h('dt', null, 'UU'), h('dd', null, fmtNum(summary.uus))),
      others.map((m) => h('div', null, h('dt', null, m.short), h('dd', null, fmtNum(summary.metrics[m.id])))),
      h('div', null, h('dt', null, '更新'), h('dd', null, fmtDateTime(app.updated)))
    ),
    h('div', { class: 'app-card-spark' }, sparkline(daily.map((d) => d.metrics?.[pv.id] || 0), app.slot, { height: 64 }))
  );
}

function compareTable(ctx, rows) {
  const cols = [
    { id: 'name', label: 'アプリ', get: (r) => r.app.name, text: true },
    { id: 'pv', label: 'PV', get: (r) => r.summary.metrics[pvMetricOf(r.app).id] || 0, format: fmtNum },
    { id: 'uu', label: 'UU', get: (r) => r.summary.uus, format: fmtNum },
    { id: 'pvuu', label: 'PV/UU', get: (r) => (r.summary.uus ? (r.summary.metrics[pvMetricOf(r.app).id] || 0) / r.summary.uus : 0), format: (v) => v.toFixed(2) },
    { id: 'requests', label: 'リクエスト', get: (r) => r.summary.requests, format: fmtNum },
    { id: 'bytes', label: '転送量', get: (r) => r.summary.bytes, format: fmtBytes },
    { id: 'cache', label: 'キャッシュ', get: (r) => r.summary.cache_hit_rate, format: (v) => fmtPct(v) },
    { id: 'latency', label: '応答速度', get: (r) => r.summary.avg_latency_ms, format: fmtMs },
    { id: 'mobile', label: 'モバイル比', get: (r) => r.mobileShare, format: (v) => fmtPct(v) },
    { id: 'ref', label: '外部流入トップ', get: (r) => r.topReferrer, text: true }
  ];
  const sort = ctx.state.ui.sort || { col: 'pv', dir: -1 };
  const col = cols.find((c) => c.id === sort.col) || cols[1];
  const sorted = [...rows].sort((a, b) => {
    const [x, y] = [col.get(a), col.get(b)];
    return (col.text ? String(x).localeCompare(String(y), 'ja') : x - y) * sort.dir;
  });
  const onSort = (id) => ctx.setUi('sort', { col: id, dir: sort.col === id ? -sort.dir : (cols.find((c) => c.id === id).text ? 1 : -1) });

  return h('div', { class: 'table-wrap' },
    h('table', { class: 'data-table' },
      h('thead', null, h('tr', null, cols.map((c) =>
        h('th', { class: c.text ? '' : 'num', 'aria-sort': sort.col === c.id ? (sort.dir > 0 ? 'ascending' : 'descending') : null },
          h('button', { type: 'button', class: 'th-btn', onclick: () => onSort(c.id) }, c.label, sort.col === c.id ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''))
      ))),
      h('tbody', null, sorted.map((r) => h('tr', null, cols.map((c) =>
        c.id === 'name'
          ? h('td', null, h('a', { class: 'app-link', href: `#/app/${r.app.id}` }, h('span', { class: 'dot', style: { background: seriesVar(r.app.slot) } }), r.app.name))
          : h('td', { class: c.text ? '' : 'num' }, c.format ? c.format(c.get(r)) : c.get(r))
      ))))
    )
  );
}

export function renderOverview(ctx) {
  const { state, apps } = ctx;

  // 期間は全アプリの最終日を基準に main.js が決める (アプリごとに最終日がずれても同じ窓で比較する)
  const { scope } = ctx;
  const range = scope.viewRange;
  const monthly = scope.mode === 'month';
  const unit = monthly ? '月次' : '日次';

  const rows = apps.map((app) => {
    const stats = ctx.stats(app);
    if (!stats) return { app, stats: null, summary: null };
    const ids = app.metrics.map((m) => m.id);
    const devices = dimFor(stats, 'devices', range);
    const devTotal = devices.rows.reduce((a, r) => a + r.value, 0);
    const referrers = dimFor(stats, 'referrers', range);
    return {
      app, stats,
      summary: summaryFor(stats, range, ids),
      prev: range ? previousSummaryFor(stats, range, ids) : null,
      daily: filterDaily(stats, range),
      devices,
      referrers,
      mobileShare: devTotal ? ((devices.rows.find((r) => r.key === 'Mobile')?.value || 0) / devTotal) * 100 : 0,
      topReferrer: referrers.rows.find((r) => !['Internal', 'Direct', 'Other'].includes(r.key))?.key || '-'
    };
  });
  const loaded = rows.filter((r) => r.summary);

  const head = h('header', { class: 'page-head' },
    h('div', { class: 'page-titles' },
      h('h1', null, '横断ビュー'),
      h('p', { class: 'page-sub' }, `登録アプリ ${apps.length}件 · データあり ${loaded.length}件`,
        scope.max ? ` · データ期間 ${scope.min} 〜 ${scope.max}` : '')
    )
  );

  if (!loaded.length) {
    return h('div', { class: 'page' }, head,
      h('div', { class: 'app-grid' }, rows.map((r) => appCard(ctx, r))),
      h('p', { class: 'empty' }, apps.length ? 'データのあるアプリがまだありません。' : 'apps.json にアプリを登録してください。'));
  }

  // --- 合計 KPI ---
  const total = (fn) => loaded.reduce((a, r) => a + fn(r.summary, r.app), 0);
  const withPrev = loaded.filter((r) => r.prev);
  const totalDelta = (fn) =>
    withPrev.length === loaded.length && range ? deltaBadge(deltaPct(total(fn), withPrev.reduce((a, r) => a + fn(r.prev, r.app), 0))) : null;
  const pvSum = COMPARE[0].sum;
  // --- 比較タイムライン ---
  const metric = COMPARE.find((m) => m.id === (state.ui.cmpMetric || 'pv'));
  const mode = state.ui.cmpMode || 'line';
  const dates = monthly ? monthsBetween(scope.window.from, scope.window.to) : dateList(scope.window.from, scope.window.to);
  const series = loaded.map((r) => {
    const byDate = new Map(r.daily.map((d) => [d.date, metric.day(d, r.app)]));
    return { label: r.app.name, slot: r.app.slot, folded: r.app.folded, data: dates.map((d) => byDate.get(d) ?? null) }; // データの無い日は線を切る
  });
  const sumByDate = (fn) => {
    const acc = new Map(dates.map((d) => [d, 0]));
    for (const r of loaded) for (const d of r.daily) if (acc.has(d.date)) acc.set(d.date, acc.get(d.date) + (fn(d, r.app) || 0));
    return [...acc.values()];
  };
  const kpis = h('div', { class: 'kpi-grid' },
    kpiTile({ label: '合計PV', num: total(pvSum), hint: '全アプリのページビュー', delta: totalDelta(pvSum), spark: sumByDate(COMPARE[0].day) }),
    kpiTile({ label: '合計UU', num: total((s) => s.uus), hint: 'アプリ間の重複は除いていません', delta: totalDelta((s) => s.uus), spark: sumByDate((d) => d.uus) }),
    kpiTile({ label: '合計リクエスト数', num: total((s) => s.requests), hint: '全リクエスト', delta: totalDelta((s) => s.requests), spark: sumByDate((d) => d.requests) }),
    kpiTile({ label: '合計転送量', num: total((s) => s.bytes), format: fmtBytes, hint: 'CloudFront配信サイズ', delta: totalDelta((s) => s.bytes), spark: sumByDate((d) => d.bytes) })
  );
  const cmp = chartBox(340);
  const cmpCard = card({
    title: 'アプリ別の推移比較', subtitle: `${metric.label} · ${unit}`,
    actions: [
      segmented(COMPARE, metric.id, (v) => ctx.setUi('cmpMetric', v), '比較する指標'),
      segmented([{ id: 'line', label: '折れ線' }, { id: 'stack', label: '積み上げ' }], mode, (v) => ctx.setUi('cmpMode', v), '表示形式')
    ]
  }, cmp.box);

  // --- シェア / 時間帯 ---
  const shareRows = loaded.map((r) => ({ label: r.app.name, value: metric.sum(r.summary, r.app), slot: r.app.slot })).sort((a, b) => b.value - a.value);
  const hod = chartBox(260);

  // --- デバイス構成 ---
  const deviceCard = card({ title: 'デバイス構成', subtitle: 'アプリごとの Mobile / Desktop / Tablet 比率',
      note: loaded.some((r) => !r.devices.exact) ? '※ 日次内訳の無いアプリは全期間の集計です' : null },
    loaded.map((r) => h('div', { class: 'device-row' },
      h('div', { class: 'device-name' }, h('span', { class: 'dot', style: { background: seriesVar(r.app.slot) } }), r.app.name),
      shareBar(DEVICE_ORDER.map((k, i) => ({ label: k, slot: i + 1, value: r.devices.rows.find((x) => x.key === k)?.value || 0 })))
    ))
  );

  // --- 流入元 (合算) ---
  const refTotals = new Map();
  for (const r of loaded) for (const x of r.referrers.rows) {
    if (x.key === 'Internal') continue;
    refTotals.set(x.key, (refTotals.get(x.key) || 0) + x.value);
  }
  const refRows = [...refTotals].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);

  const page = h('div', { class: 'page' },
    head,
    monthly ? h('p', { class: 'banner' }, '表示期間が400日を超えるため、月単位で集計しています。日次で見るには表示期間を絞ってください。') : null,
    kpis,
    card({ title: 'アプリ別 PV', subtitle: `表示期間の${pvLabel(loaded)} · 数字を押すとアプリの画面へ`, cls: 'flap-card' },
      flapBoard([...loaded].sort((a, b) => pvSum(b.summary, b.app) - pvSum(a.summary, a.app)).map((r) => ({
        label: r.app.name, value: pvSum(r.summary, r.app), slot: r.app.slot, href: `#/app/${r.app.id}`,
        sub: `UU ${fmtNum(r.summary.uus)}`
      })), { key: `board|${range?.from}|${range?.to}|${loaded.map((r) => pvSum(r.summary, r.app)).join(',')}` })),
    h('h2', { class: 'section-title' }, 'アプリ'),
    h('div', { class: 'app-grid' }, rows.map((r) => appCard(ctx, r))),
    h('h2', { class: 'section-title' }, '比較'),
    cmpCard,
    h('div', { class: 'grid-2' },
      card({ title: 'アプリ別シェア', subtitle: `${metric.label} の内訳` }, barList(shareRows, { limit: 12, format: metric.format })),
      card({ title: '時間帯別アクセス', subtitle: 'リクエスト数 · アプリ別の積み上げ' }, hod.box)
    ),
    card({ title: 'アプリ比較表', subtitle: '列見出しで並べ替え' }, compareTable(ctx, loaded)),
    h('div', { class: 'grid-2' },
      deviceCard,
      card({ title: '流入元ランキング (合算)', subtitle: '全アプリ合計 · サイト内遷移 (Internal) を除く',
          note: loaded.some((r) => !r.referrers.exact) ? '※ 日次内訳の無いアプリは全期間の集計です' : null },
        barList(refRows, { limit: 10 }))
    )
  );

  queueMicrotask(() => {
    const opts = { labels: dates.map((d) => (monthly ? d : d.slice(5))), series: foldSeries(series), yFormat: metric.format, label: `アプリ別の${metric.label}推移` };
    if (mode === 'stack') barChart(cmp.canvas, { ...opts, stacked: true });
    else lineChart(cmp.canvas, opts);
    barChart(hod.canvas, {
      labels: Array.from({ length: 24 }, (_, i) => `${i}時`), label: '時間帯別アクセス (アプリ別)', maxTicks: 24, stacked: true,
      series: foldSeries(loaded.map((r) => ({ label: r.app.name, slot: r.app.slot, folded: r.app.folded, data: hourOfDayFor(r.stats, range) })))
    });
  });

  return page;
}
