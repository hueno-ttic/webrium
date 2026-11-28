// Webrium - アプリ別ダッシュボード
// 共通セクション (KPI / 推移 / 配信 / 環境 / ランキング) + apps.json の sections で定義した固有チャート。

import {
  filterDaily, filterHourly, summaryFor, previousSummaryFor,
  breakdownFor, dimFor, hourOfDayFor, dailyToCsv
} from '../core/model.js';
import { h, card, segmented, fmtNum, fmtBytes, fmtPct, fmtMs, fmtDateTime, deltaPct, deltaBadge, downloadText } from '../ui/dom.js';
import { lineChart, barChart, chartBox, barList, shareBar, seriesVar, kpiTile } from '../ui/charts.js';

const DELIVERY_METRICS = [
  { id: 'requests', label: 'リクエスト数', get: (r) => r.requests, format: fmtNum },
  { id: 'bytes', label: '転送量', get: (r) => r.bytes, format: fmtBytes },
  { id: 'latency', label: '応答速度', get: (r) => r.avg_latency_ms, format: fmtMs },
  { id: 'cache', label: 'キャッシュヒット率', get: (r) => r.cache_hit_rate, format: (v) => fmtPct(v) }
];

function emptyState(ctx, app) {
  return h('div', { class: 'card empty-state' },
    h('h3', null, app.status === 'loading' ? 'データを読み込み中…' : 'まだデータがありません'),
    app.status === 'error' ? h('p', { class: 'card-sub' }, `要約データを取得できませんでした: ${app.error}`) : null,
    app.status !== 'loading'
      ? h('p', null, 'CloudFront のログファイル (.gz / .log) をこの画面にドロップするか、',
          h('code', null, `node scripts/aggregate.mjs ${app.id} <ログのフォルダ>`), ' で統計データを生成してください。')
      : null,
    app.status !== 'loading'
      ? h('div', { class: 'btn-row' },
          h('button', { type: 'button', class: 'btn btn-primary', onclick: () => ctx.ingest.pickFiles(app) }, 'ログファイル読込'),
          h('button', { type: 'button', class: 'btn', onclick: () => ctx.ingest.openS3(app) }, 'S3連携設定'))
      : null
  );
}

function appHeader(ctx, app, rows) {
  const sourceLabel = app.source || '要約データ (JSON)';
  return h('header', { class: 'page-head', style: `--tint:${seriesVar(app.slot)}` },
    h('div', { class: 'page-titles' },
      h('h1', null, h('span', { class: 'dot', style: { background: seriesVar(app.slot) } }), app.name,
        app.demo ? h('span', { class: 'tag' }, 'デモデータ') : null),
      h('p', { class: 'page-sub' }, app.description,
        app.url ? [app.description ? ' · ' : '', h('a', { href: app.url, target: '_blank', rel: 'noopener' }, app.url.replace(/^https?:\/\//, '').replace(/\/$/, ''))] : null),
      h('p', { class: 'status-line' },
        h('span', { class: `status-dot ${app.status}` }), sourceLabel,
        app.updated ? ` · 更新: ${fmtDateTime(app.updated)}` : '')
    ),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => ctx.ingest.pickFiles(app) }, 'ログファイル読込'),
      h('button', { type: 'button', class: 'btn', onclick: () => ctx.ingest.openS3(app) }, 'S3連携設定'),
      rows.length
        ? h('button', { type: 'button', class: 'btn', onclick: () => downloadText(`${app.id}-daily.csv`, dailyToCsv(rows, app)) }, 'CSV出力')
        : null
    )
  );
}

/** apps.json の sections[].charts[] を 1 枚のカードにする。 */
function customChart(app, stats, range, def, summary) {
  // rates: 基準の指標 (base) に対する各指標の割合。例: 開始数に対する準備完了・完了・途中終了
  if (def.type === 'rates') {
    // 参照先は指標 ("starts" / { metric }) か、内訳の 1 つの値 ({ breakdown, key })。
    // 後者は「ある項目が付いているログだけ」を分母にしたいときに使う
    const ref = (r) => (typeof r === 'string' ? { metric: r } : r || {});
    const name = (r) => r.label || app.metrics.find((m) => m.id === r.metric)?.label || r.metric || r.breakdown;
    const count = (r) => (r.breakdown ? breakdownFor(stats, r.breakdown, range).values[r.key] : summary.metrics?.[r.metric]) || 0;
    const baseRef = ref(def.base);
    const base = count(baseRef);
    const rows = (def.items || []).map((it, i) => ({ label: name(ref(it)), value: count(ref(it)), slot: i + 1 }));
    const body = base > 0
      ? [h('p', { class: 'card-sub' }, `${name(baseRef)} ${fmtNum(base)} を 100% とした割合`), barList(rows, { limit: rows.length, expandable: false, total: base, scaleMax: base })]
      : h('p', { class: 'empty' }, 'データがありません');
    return card({ title: def.title, subtitle: def.subtitle, note: def.note || null }, body);
  }

  const bd = app.breakdowns.find((b) => b.id === def.breakdown);
  if (!bd) return card({ title: def.title || def.breakdown }, h('p', { class: 'empty' }, `内訳 "${def.breakdown}" が定義されていません`));
  const { values, exact } = breakdownFor(stats, bd.id, range);
  const note = exact ? null : '※ このデータには日次の内訳が無いため、全期間の集計を表示しています';
  const keys = bd.keys?.length ? bd.keys : Object.keys(values).map((k) => ({ key: k, label: k }));

  if (def.type === 'share') {
    let segments;
    if (def.groups) {
      segments = def.groups.map((g, i) => ({ label: g.label, slot: i + 1, value: g.keys.reduce((a, k) => a + (values[k] || 0), 0) }));
    } else {
      // 色はキー定義の位置で固定する (ゼロ件を隠しても残りの色は変わらない)
      segments = keys.map((k, i) => ({ label: k.label, slot: i + 1, value: values[k.key] || 0 }));
      if (def.hideZero) segments = segments.filter((s) => s.value > 0);
    }
    const total = segments.reduce((a, s) => a + s.value, 0);
    const top = segments[0];
    const headline = def.groups && top && total > 0 ? { value: fmtPct((top.value / total) * 100), label: top.label } : null;
    return card({ title: def.title, subtitle: def.subtitle, note }, shareBar(segments, { headline }));
  }

  const rows = keys.map((k) => ({ label: k.label, value: values[k.key] || 0 }));
  // 1 件も無いときは、0 の行を並べずに「データがありません」とだけ出す
  const body = rows.some((r) => r.value > 0) ? barList(rows, { limit: rows.length, expandable: false }) : h('p', { class: 'empty' }, 'データがありません');
  return card({ title: def.title, subtitle: def.subtitle, note }, body);
}

function pathsCard(rows, exact) {
  const body = h('div', { class: 'table-wrap' });
  const draw = (filter) => {
    const q = filter.trim().toLowerCase();
    const filtered = q ? rows.filter((r) => r.key.toLowerCase().includes(q)) : rows;
    const total = filtered.reduce((a, r) => a + r.value, 0);
    body.replaceChildren(
      filtered.length
        ? h('table', { class: 'data-table' },
            h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'パス'), h('th', { class: 'num' }, 'リクエスト数'), h('th', { class: 'num' }, '割合'))),
            h('tbody', null, filtered.slice(0, 50).map((r, i) =>
              h('tr', null, h('td', { class: 'rank' }, i + 1), h('td', { class: 'mono' }, r.key), h('td', { class: 'num' }, fmtNum(r.value)), h('td', { class: 'num' }, fmtPct((r.value / total) * 100)))
            )))
        : h('p', { class: 'empty' }, '該当するパスが見つかりません')
    );
  };
  const search = h('input', { type: 'search', class: 'input', placeholder: 'パスを検索…', 'aria-label': 'パスを検索', oninput: (e) => draw(e.target.value) });
  draw('');
  return card({ title: 'リクエストパス ランキング', subtitle: '上位リクエストされたURIパス', actions: search, note: exact ? null : '※ 全期間の集計です' }, body);
}

function referrersCard(rows, exact) {
  const total = rows.reduce((a, r) => a + r.value, 0);
  return card({ title: '参照元 (Referer) ランキング', subtitle: 'アクセス流入元', note: exact ? null : '※ 全期間の集計です' },
    h('div', { class: 'table-wrap' },
      rows.length
        ? h('table', { class: 'data-table' },
            h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'ドメイン / ソース'), h('th', { class: 'num' }, 'アクセス数'), h('th', { class: 'num' }, '割合'))),
            h('tbody', null, rows.slice(0, 30).map((r, i) =>
              h('tr', null, h('td', { class: 'rank' }, i + 1), h('td', null, h('strong', null, r.key)), h('td', { class: 'num' }, fmtNum(r.value)), h('td', { class: 'num' }, fmtPct((r.value / total) * 100)))
            )))
        : h('p', { class: 'empty' }, 'データがありません')
    )
  );
}

function dailyTable(app, rows, monthly) {
  const ordered = [...rows].reverse();
  return h('details', { class: 'card details' },
    h('summary', null, h('h3', null, monthly ? '月次データ表' : '日次データ表'),
      h('span', { class: 'card-sub' }, `${rows.length}${monthly ? 'か月' : '日'}分 · グラフと同じ値を表で確認できます`)),
    h('div', { class: 'table-wrap tall' },
      h('table', { class: 'data-table' },
        h('thead', null, h('tr', null,
          h('th', null, monthly ? '月' : '日付'),
          app.metrics.map((m) => h('th', { class: 'num' }, m.short)),
          h('th', { class: 'num' }, 'UU'), h('th', { class: 'num' }, 'リクエスト'), h('th', { class: 'num' }, '転送量'),
          h('th', { class: 'num' }, '応答速度'), h('th', { class: 'num' }, 'キャッシュ'))),
        h('tbody', null, ordered.map((d) => h('tr', null,
          h('td', { class: 'mono' }, d.date),
          app.metrics.map((m) => h('td', { class: 'num' }, fmtNum(d.metrics?.[m.id]))),
          h('td', { class: 'num' }, fmtNum(d.uus)), h('td', { class: 'num' }, fmtNum(d.requests)), h('td', { class: 'num' }, fmtBytes(d.bytes)),
          h('td', { class: 'num' }, fmtMs(d.avg_latency_ms)), h('td', { class: 'num' }, fmtPct(d.cache_hit_rate)))))
      )
    )
  );
}

export function renderApp(ctx, app) {
  const { state } = ctx;
  const stats = ctx.stats(app);
  if (!stats) return h('div', { class: 'page' }, appHeader(ctx, app, []), emptyState(ctx, app));

  const range = ctx.scope.viewRange;
  const monthly = ctx.scope.mode === 'month';
  const metricIds = app.metrics.map((m) => m.id);
  const daily = filterDaily(stats, range);
  const hourly = filterHourly(stats, range);
  const summary = summaryFor(stats, range, metricIds);
  const prev = range ? previousSummaryFor(stats, range, metricIds) : null;
  const delta = (cur, before) => (prev ? deltaBadge(deltaPct(cur, before)) : null);

  // --- KPI ---
  const kpis = h('div', { class: 'kpi-grid' },
    app.metrics.map((m, i) => kpiTile({
      label: m.label, value: fmtNum(summary.metrics[m.id]), hint: m.hint, slot: i + 2,
      spark: daily.map((d) => d.metrics?.[m.id] || 0),
      delta: delta(summary.metrics[m.id], prev?.metrics[m.id])
    })),
    kpiTile({
      label: 'ユニークユーザー (UU)', value: fmtNum(summary.uus),
      hint: summary.uuExact ? 'IPベース推定（重複除外）' : summary.uuNote || '日次UUの合計（日跨ぎ重複あり）',
      delta: delta(summary.uus, prev?.uus), spark: daily.map((d) => d.uus)
    }),
    kpiTile({ label: 'リクエスト数', value: fmtNum(summary.requests), hint: '全リクエスト', delta: delta(summary.requests, prev?.requests), spark: daily.map((d) => d.requests) }),
    kpiTile({ label: '転送データ量', value: fmtBytes(summary.bytes), hint: 'CloudFront配信サイズ', delta: delta(summary.bytes, prev?.bytes), spark: daily.map((d) => d.bytes) }),
    kpiTile({ label: 'キャッシュヒット率', value: fmtPct(summary.cache_hit_rate), hint: 'Hit & RefreshHit', spark: daily.map((d) => d.cache_hit_rate) }),
    kpiTile({ label: '平均応答速度', value: fmtMs(summary.avg_latency_ms), hint: 'Time-taken 平均値', spark: daily.map((d) => d.avg_latency_ms) })
  );

  // --- 推移 ---
  const scale = monthly ? 'daily' : state.ui.scale || 'daily';
  const unit = monthly ? '月次' : scale === 'daily' ? '日次' : '時間単位';
  const rows = scale === 'daily' ? daily : hourly;
  const labels = rows.map((r) => r.date || r.time.slice(5));
  const scaleToggle = monthly ? null
    : segmented([{ id: 'daily', label: '日次' }, { id: 'hourly', label: '時間単位' }], scale, (v) => ctx.setUi('scale', v), '集計単位');

  const timeline = chartBox(320);
  const timelineCard = card({ title: 'アクセス数推移', subtitle: `UU と各指標 · ${unit}`, actions: scaleToggle }, timeline.box);

  const dm = DELIVERY_METRICS.find((m) => m.id === (state.ui.delivery || 'requests'));
  const delivery = chartBox(240);
  const deliveryCard = card({
    title: '配信状況の推移', subtitle: `${dm.label} · ${unit}`,
    actions: segmented(DELIVERY_METRICS, dm.id, (v) => ctx.setUi('delivery', v), '配信指標')
  }, delivery.box);

  // --- 分布・内訳 ---
  const hod = chartBox(260);
  const edges = dimFor(stats, 'edges', range);
  const status = dimFor(stats, 'status_codes', range);
  const devices = dimFor(stats, 'devices', range);
  const os = dimFor(stats, 'os', range);
  const browsers = dimFor(stats, 'browsers', range);
  const paths = dimFor(stats, 'paths', range);
  const referrers = dimFor(stats, 'referrers', range);
  const toRows = (d, map = (k) => k) => d.rows.map((r) => ({ label: map(r.key), value: r.value }));
  const allTimeNote = (d) => (d.exact ? null : '※ 全期間の集計です');
  const anyInexact = stats.dimsAllTime || [edges, status, devices, os, browsers, paths, referrers].some((d) => !d.exact);

  const page = h('div', { class: 'page' },
    appHeader(ctx, app, daily),
    monthly
      ? h('p', { class: 'banner' }, '表示期間が400日を超えるため、月単位で集計しています。日次・時間単位で見るには表示期間を絞ってください。')
      : null,
    (range || stats.dimsAllTime) && anyInexact
      ? h('p', { class: 'banner' }, '※ 旧データから移行した期間は内訳を日別に持たないため、内訳チャート（ステータス/デバイス/地域等）とランキング表は移行期間全体の集計です')
      : null,
    kpis,
    timelineCard,
    deliveryCard,
    h('div', { class: 'grid-2' },
      card({ title: '時間帯別アクセス分布', subtitle: '24時間頻度分布 (リクエスト数)' }, hod.box),
      card({ title: 'アクセス地域 (エッジ所在地)', subtitle: 'AWS Edge Location', note: allTimeNote(edges) }, barList(toRows(edges), { limit: 10 }))
    ),
    h('div', { class: 'grid-3' },
      card({ title: 'レスポンスステータス', subtitle: 'HTTPステータス比率', note: allTimeNote(status) }, barList(toRows(status, (k) => `HTTP ${k}`), { limit: 8 })),
      card({ title: 'デバイス別比率', subtitle: 'PC vs モバイル vs タブレット', note: allTimeNote(devices) },
        shareBar(devices.rows.map((r) => ({ label: r.key, value: r.value, slot: ['Mobile', 'Desktop', 'Tablet'].indexOf(r.key) + 1 || 4 })))),
      card({ title: 'ブラウザ/OS比率', subtitle: '閲覧環境の内訳', note: allTimeNote(os) },
        h('h4', { class: 'mini-title' }, 'OS'), barList(toRows(os), { limit: 5 }),
        h('h4', { class: 'mini-title' }, 'ブラウザ'), barList(toRows(browsers), { limit: 5, slot: 2 }))
    ),
    app.sections.map((sec) => [
      h('h2', { class: 'section-title' }, sec.title),
      h('div', { class: sec.charts.length >= 3 ? 'grid-3' : sec.charts.length === 2 ? 'grid-2' : 'grid-1' },
        sec.charts.map((def) => customChart(app, stats, range, def, summary)))
    ]),
    h('h2', { class: 'section-title' }, 'ランキング'),
    h('div', { class: 'grid-2' }, pathsCard(paths.rows, paths.exact), referrersCard(referrers.rows, referrers.exact)),
    dailyTable(app, daily, monthly)
  );

  // canvas は DOM に入ってから描く
  queueMicrotask(() => {
    lineChart(timeline.canvas, {
      labels,
      label: `${app.name} のアクセス数推移`,
      yTitle: 'アクセス数',
      series: [
        { label: 'ユニークユーザー (UU)', slot: 1, data: rows.map((r) => r.uus) },
        ...app.metrics.map((m, i) => ({ label: m.label, slot: i + 2, data: rows.map((r) => r.metrics?.[m.id] || 0) }))
      ]
    });
    lineChart(delivery.canvas, {
      labels, label: `${app.name} の${dm.label}推移`, yFormat: dm.format,
      series: [{ label: dm.label, slot: 1, data: rows.map(dm.get) }]
    });
    barChart(hod.canvas, {
      labels: Array.from({ length: 24 }, (_, i) => `${i}時`), label: '時間帯別アクセス分布', maxTicks: 24,
      series: [{ label: 'リクエスト数', slot: 1, data: hourOfDayFor(stats, range) }]
    });
  });

  return page;
}
