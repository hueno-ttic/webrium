// Webrium - アプリ別ダッシュボード
// 共通セクション (KPI / 推移 / 配信 / 環境 / ランキング) + apps.json の sections で定義した固有チャート。

import {
  filterDaily, filterHourly, summaryFor, previousSummaryFor,
  breakdownFor, dimFor, hourOfDayFor, weekdayHourFor, dailyToCsv
} from '../core/model.js';
import { h, card, segmented, fmtNum, fmtBytes, fmtPct, fmtMs, fmtDateTime, deltaPct, deltaBadge, downloadText } from '../ui/dom.js';
import { lineChart, chartBox, barList, shareBar, seriesVar, kpiTile } from '../ui/charts.js';
import { radialHours, isoCity, bubbles, particleFlow, funnel, people, gauges, butterfly, radar, rangeBars } from '../ui/viz.js';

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

/** 内訳のキー定義 (apps.json の順)。定義が無ければ集計にあるキーをそのまま使う。 */
function keysOf(app, id, values) {
  const bd = app.breakdowns.find((b) => b.id === id);
  return bd?.keys?.length ? bd.keys : Object.keys(values).map((k) => ({ key: k, label: k }));
}

/**
 * 度数分布の区分を [{ub, count}] にする。キーは区分の上限 ("60" = 〜60)。
 * 数字でないキー ("over" / "more") は最後の区分の外側とみなす。
 */
function binsOf(app, id, values) {
  return keysOf(app, id, values).map((k) => ({ ub: /^-?\d+(\.\d+)?$/.test(k.key) ? Number(k.key) : Infinity, count: values[k.key] || 0 }));
}

/** 度数分布の平均 (目安)。区分の上限値で重み付けし、「超」は 1 区分ぶん外側の値で数える。 */
function meanOfBins(bins) {
  const nums = bins.filter((b) => Number.isFinite(b.ub)).map((b) => b.ub);
  const last = nums[nums.length - 1] ?? 0;
  const over = last + (nums.length > 1 ? last - nums[nums.length - 2] : 1);
  const n = bins.reduce((a, b) => a + b.count, 0);
  return n ? bins.reduce((a, b) => a + (Number.isFinite(b.ub) ? b.ub : over) * b.count, 0) / n : 0;
}

/** apps.json の sections[].charts[] を 1 枚のカードにする。 */
function customChart(app, stats, range, def, summary) {
  const cardOf = (body, extra = {}) => card({ title: def.title, subtitle: def.subtitle, note: def.note || null, cls: def.wide ? 'span-all' : '', ...extra }, body);
  const valuesOf = (id) => breakdownFor(stats, id, range).values;
  // 参照先は指標 ("starts" / { metric }) か、内訳の 1 つの値 ({ breakdown, key })
  const refOf = (r) => (typeof r === 'string' ? { metric: r } : r || {});
  const refName = (r) => r.label || app.metrics.find((m) => m.id === r.metric)?.label || r.metric || r.breakdown;
  const refCount = (r) => (r.breakdown ? valuesOf(r.breakdown)[r.key] : summary.metrics?.[r.metric]) || 0;
  const tpl = (str, p) => String(str).replaceAll('{p}', p);

  // funnel / people: 指標や内訳の値を段に並べる (先頭が 100%)
  if (def.type === 'funnel' || def.type === 'people') {
    const steps = (def.steps || []).map((st) => { const r = refOf(st); return { label: refName(r), value: refCount(r) }; });
    return cardOf(def.type === 'funnel' ? funnel(steps) : people(steps));
  }

  // gauges: 勝ち負けの内訳からクリア率。dist を指定すると、その分布を下に小さく描く
  if (def.type === 'gauges') {
    const items = (def.items || []).map((it, i) => {
      const v = valuesOf(it.breakdown);
      const total = Object.values(v).reduce((a, x) => a + (x || 0), 0);
      const dist = it.dist ? binsOf(app, it.dist, valuesOf(it.dist)).map((b) => b.count) : null;
      return { label: it.label, slot: it.slot || i + 1, win: v[it.win ?? '1'] || 0, total, dist };
    });
    return cardOf(gauges(items));
  }

  // butterfly: 同じ区分の 2 つの内訳を、それぞれの合計に対する割合で左右に並べる
  if (def.type === 'butterfly') {
    const lv = valuesOf(def.left.breakdown), rv = valuesOf(def.right.breakdown);
    const keys = keysOf(app, def.left.breakdown, { ...lv, ...rv });
    return cardOf(butterfly(keys,
      { label: def.left.label, slot: def.left.slot || 1, values: lv },
      { label: def.right.label, slot: def.right.slot || 2, values: rv }));
  }

  // radar: 系列ごとに {p} を差し替えた内訳から軸の値を出す
  if (def.type === 'radar') {
    const axisValue = (ax, p) => {
      const id = tpl(ax.breakdown, p);
      const v = valuesOf(id);
      const total = Object.values(v).reduce((a, x) => a + (x || 0), 0);
      if (ax.kind === 'rate') return total ? ((v[ax.key ?? '1'] || 0) / total) * 100 : 0;
      if (ax.kind === 'total') return total;
      const mean = meanOfBins(binsOf(app, id, v));
      return ax.kind === 'inverse-mean' ? (total ? 1 / (1 + mean) : 0) : mean;
    };
    const fmtOf = (ax) => (ax.kind === 'rate' ? (x) => fmtPct(x) : ax.kind === 'inverse-mean' ? (x) => (x ? `平均 ${(1 / x - 1).toFixed(1)}` : '-') : ax.kind === 'mean' ? (x) => `平均 ${fmtNum(x)}${ax.unit || ''}` : fmtNum);
    const axes = (def.axes || []).map((ax) => ({ label: ax.label, format: fmtOf(ax) }));
    const series = (def.series || []).map((sr, i) => ({ label: sr.label, slot: sr.slot || i + 1, values: (def.axes || []).map((ax) => axisValue(ax, sr.p)) }));
    return cardOf(radar(axes, series));
  }

  // ranges: 度数分布から 10/25/50/75/90% の位置を求めて帯で描く
  if (def.type === 'ranges') {
    const items = (def.items || []).map((it, i) => ({ label: it.label, slot: it.slot || i + 1, bins: binsOf(app, it.breakdown, valuesOf(it.breakdown)) }));
    const unit = def.unit || '';
    const format = unit === '秒' ? (v) => (v >= 60 ? `${Math.floor(v / 60)}分${Math.round(v % 60) ? `${Math.round(v % 60)}秒` : ''}` : `${Math.round(v)}秒`) : (v) => `${fmtNum(v)}${unit}`;
    const steps = unit === '秒' ? [10, 15, 30, 60, 120, 180, 300, 600, 1800, 3600] : undefined;
    return cardOf(rangeBars(items, { format, steps }));
  }

  // flow: 内訳の値を流入元として、粒子でアプリへ流し込む
  if (def.type === 'flow') {
    const v = valuesOf(def.breakdown);
    const rows = keysOf(app, def.breakdown, v).map((k) => ({ label: k.label, value: v[k.key] || 0 })).filter((r) => r.value > 0);
    return cardOf(particleFlow(rows, { target: def.target || app.name }));
  }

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

/** 流入元の上位 4 件 + 残りを「その他」にまとめる (Internal は除く)。 */
function referrerFlowRows(rows) {
  const ext = rows.filter((r) => r.key !== 'Internal');
  const top = ext.slice(0, 4).map((r) => ({ label: r.key, value: r.value }));
  const rest = ext.slice(4).reduce((a, r) => a + r.value, 0);
  return rest ? [...top, { label: 'その他', value: rest }] : top;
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
      label: m.label, num: summary.metrics[m.id] || 0, hint: m.hint, slot: i + 2,
      spark: daily.map((d) => d.metrics?.[m.id] || 0),
      delta: delta(summary.metrics[m.id], prev?.metrics[m.id])
    })),
    kpiTile({
      label: 'ユニークユーザー (UU)', num: summary.uus || 0,
      hint: summary.uuExact ? 'IPベース推定（重複除外）' : summary.uuNote || '日次UUの合計（日跨ぎ重複あり）',
      delta: delta(summary.uus, prev?.uus), spark: daily.map((d) => d.uus)
    }),
    kpiTile({ label: 'リクエスト数', num: summary.requests || 0, hint: '全リクエスト', delta: delta(summary.requests, prev?.requests), spark: daily.map((d) => d.requests) }),
    kpiTile({ label: '転送データ量', num: summary.bytes || 0, format: fmtBytes, hint: 'CloudFront配信サイズ', delta: delta(summary.bytes, prev?.bytes), spark: daily.map((d) => d.bytes) }),
    kpiTile({ label: 'キャッシュヒット率', num: summary.cache_hit_rate || 0, format: (v) => fmtPct(v), ring: summary.cache_hit_rate || 0, hint: 'Hit & RefreshHit', spark: daily.map((d) => d.cache_hit_rate) }),
    kpiTile({ label: '平均応答速度', num: summary.avg_latency_ms || 0, format: fmtMs, hint: 'Time-taken 平均値', spark: daily.map((d) => d.avg_latency_ms) })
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
      card({ title: '時間帯別アクセス分布', subtitle: '24 時間の文字盤 · リクエスト数' }, radialHours(hourOfDayFor(stats, range))),
      card({ title: 'アクセス地域 (エッジ所在地)', subtitle: 'AWS Edge Location', note: allTimeNote(edges) }, barList(toRows(edges), { limit: 10 }))
    ),
    card({ title: '曜日 × 時間帯', subtitle: '手前から奥へ月曜〜日曜、左から右へ 0〜23 時 · 高いほどリクエストが多い' },
      isoCity(weekdayHourFor(stats, range))),
    h('div', { class: 'grid-2' },
      card({ title: 'レスポンスステータス', subtitle: 'HTTPステータス比率', note: allTimeNote(status) }, barList(toRows(status, (k) => `HTTP ${k}`), { limit: 8 })),
      card({ title: 'デバイス別比率', subtitle: 'PC vs モバイル vs タブレット', note: allTimeNote(devices) },
        shareBar(devices.rows.map((r) => ({ label: r.key, value: r.value, slot: ['Mobile', 'Desktop', 'Tablet'].indexOf(r.key) + 1 || 4 }))))
    ),
    card({ title: 'OS / ブラウザ', subtitle: '閲覧環境 · 円の面積がリクエスト数', note: allTimeNote(os) },
      bubbles([{ title: 'OS', rows: toRows(os) }, { title: 'ブラウザ', rows: toRows(browsers) }])),
    app.sections.map((sec) => [
      h('h2', { class: 'section-title' }, sec.title),
      // wide: true のチャートは 1 行を占めるので、列数は残りの数で決める
      h('div', { class: ((n) => (n >= 3 ? 'grid-3' : n === 2 ? 'grid-2' : 'grid-1'))(sec.charts.filter((c) => !c.wide).length) },
        sec.charts.map((def) => customChart(app, stats, range, def, summary)))
    ]),
    h('h2', { class: 'section-title' }, '流入元'),
    card({ title: '流入元の流れ', subtitle: '粒の数が件数に比例 · サイト内遷移 (Internal) を除く', note: allTimeNote(referrers) },
      particleFlow(referrerFlowRows(referrers.rows), { target: app.name })),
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
  });

  return page;
}
