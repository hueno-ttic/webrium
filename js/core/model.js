// Webrium - データモデル (純粋関数のみ。ブラウザ / Node 共通)
// 要約 JSON を共通スキーマ (schema 2) に正規化し、期間での絞り込み・再集計を行う。

import { DIM_NAMES } from './aggregate.js';

const round1 = (n) => Math.round(n * 10) / 10;
const sumBy = (rows, fn) => rows.reduce((acc, r) => acc + (fn(r) || 0), 0);

/**
 * 読み込んだ JSON を schema 2 に揃える。
 * schema 2 以外は旧 magimira_wordle_view 形式 (total_<id> / 行直下に <id>) とみなして変換する。
 * 旧形式の内訳キー名は app.data.legacyBreakdowns = { <id>: { total, daily } } で対応付ける。
 */
export function normalizeDataset(raw, app) {
  if (raw && raw.schema === 2) return raw;
  const legacy = app.data?.legacyBreakdowns || {};
  const metricsOf = (row, prefix = '') => Object.fromEntries(app.metrics.map((m) => [m.id, row[prefix + m.id] || 0]));

  const convert = (stats) => {
    if (!stats) return null;
    const s = stats.summary || {};
    return {
      summary: {
        requests: s.total_requests || 0,
        uus: s.total_uus || 0,
        bytes: s.total_bytes || 0,
        avg_latency_ms: s.avg_latency_ms || 0,
        cache_hit_rate: s.cache_hit_rate || 0,
        metrics: metricsOf(s, 'total_')
      },
      daily: (stats.daily || []).map((d) => {
        const row = {
          date: d.date, requests: d.requests || 0, uus: d.uus || 0, bytes: d.bytes || 0,
          avg_latency_ms: d.avg_latency_ms || 0, cache_hit_rate: d.cache_hit_rate || 0,
          metrics: metricsOf(d)
        };
        const bds = {};
        for (const [id, keys] of Object.entries(legacy)) if (d[keys.daily]) bds[id] = d[keys.daily];
        if (Object.keys(bds).length) row.breakdowns = bds;
        return row;
      }),
      hourly_timeline: (stats.hourly_timeline || []).map((h) => ({
        time: h.time, requests: h.requests || 0, uus: h.uus || 0, bytes: h.bytes || 0,
        avg_latency_ms: h.avg_latency_ms || 0, cache_hit_rate: h.cache_hit_rate || 0,
        metrics: metricsOf(h)
      })),
      hourly: stats.hourly || Array(24).fill(0),
      breakdowns: Object.fromEntries(
        Object.entries(legacy).filter(([, keys]) => stats[keys.total]).map(([id, keys]) => [id, stats[keys.total]])
      ),
      dims: Object.fromEntries(DIM_NAMES.map((n) => [n, stats[n] || []]))
    };
  };

  return {
    schema: 2,
    app: app.id,
    last_updated: raw.last_updated || null,
    all: convert(raw.all),
    real_user: convert(raw.real_user)
  };
}

export function dateRangeOf(stats) {
  const daily = stats?.daily;
  if (!daily || daily.length === 0) return null;
  return { min: daily[0].date, max: daily[daily.length - 1].date };
}

export function shiftDate(dateStr, days) {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
}

export const PERIOD_PRESETS = [
  { id: 'all', label: '全期間' },
  { id: '7d', label: '直近7日', days: 7 },
  { id: '30d', label: '直近30日', days: 30 },
  { id: '90d', label: '直近90日', days: 90 },
  { id: '1y', label: '直近1年', days: 365 },
  { id: 'custom', label: 'カスタム' }
];

/** 期間指定 -> {from,to}。null は「絞り込みなし (全期間)」。anchorMax はデータの最終日。 */
export function resolveRange(period, anchorMax, custom) {
  if (!anchorMax) return null;
  const preset = PERIOD_PRESETS.find((p) => p.id === period);
  if (preset?.days) return { from: shiftDate(anchorMax, -(preset.days - 1)), to: anchorMax };
  if (period === 'custom' && custom?.from && custom?.to) return { from: custom.from, to: custom.to };
  return null;
}

/** 同じ長さの直前期間。 */
export function previousRange(range) {
  if (!range) return null;
  const len = daysBetween(range.from, range.to);
  return { from: shiftDate(range.from, -len), to: shiftDate(range.from, -1) };
}

export function filterDaily(stats, range) {
  const daily = stats?.daily || [];
  return range ? daily.filter((d) => d.date >= range.from && d.date <= range.to) : daily;
}

export function filterHourly(stats, range) {
  const rows = stats?.hourly_timeline || [];
  if (!range) return rows;
  return rows.filter((h) => {
    const day = (h.time || '').slice(0, 10);
    return day >= range.from && day <= range.to;
  });
}

/** 日次行から KPI を再計算する。UU は日次 UU の合計 (日跨ぎの重複は除けない)。 */
export function summarizeRows(rows, metricIds) {
  const requests = sumBy(rows, (d) => d.requests);
  const hits = sumBy(rows, (d) => (d.requests * (d.cache_hit_rate || 0)) / 100);
  const latency = sumBy(rows, (d) => d.requests * (d.avg_latency_ms || 0));
  return {
    requests,
    uus: sumBy(rows, (d) => d.uus),
    bytes: sumBy(rows, (d) => d.bytes),
    avg_latency_ms: requests > 0 ? round1(latency / requests) : 0,
    cache_hit_rate: requests > 0 ? round1((hits / requests) * 100) : 0,
    metrics: Object.fromEntries(metricIds.map((id) => [id, sumBy(rows, (d) => d.metrics?.[id])]))
  };
}

/** 表示期間の KPI。全期間なら要約値 (UU は正確)、期間指定なら日次から再計算。 */
export function summaryFor(stats, range, metricIds) {
  if (!stats) return null;
  if (!range) return { ...stats.summary, uuExact: stats.summary.uuExact ?? true };
  return { ...summarizeRows(filterDaily(stats, range), metricIds), uuExact: false };
}

/**
 * 直前期間の KPI。データが直前期間の全日をカバーしていなければ null (比較しない)。
 */
export function previousSummaryFor(stats, range, metricIds) {
  const prev = previousRange(range);
  const all = dateRangeOf(stats);
  if (!prev || !all || all.min > prev.from) return null;
  return summarizeRows(filterDaily(stats, prev), metricIds);
}

function mergeDicts(dicts) {
  const out = {};
  for (const d of dicts) for (const [k, v] of Object.entries(d || {})) out[k] = (out[k] || 0) + v;
  return out;
}

/** 内訳 (breakdown) の集計値。exact=false は「期間指定中だが日次内訳が無く全期間値を出している」。 */
export function breakdownFor(stats, id, range) {
  const total = stats?.breakdowns?.[id] || {};
  if (!range) return { values: total, exact: true };
  // あとから足した内訳で、まだ 1 件も集計されていない (全期間でも空)。「全期間の値で代用」には当たらない
  if (!Object.values(total).some(Boolean)) return { values: {}, exact: true };
  const rows = filterDaily(stats, range);
  // 日次の行が 1 つも無い (まだアクセスが無い) のは「内訳が無い旧データ」ではないので、そのまま空を返す
  if ((stats.daily || []).length && !(stats.daily || []).some((d) => d.breakdowns?.[id])) return { values: total, exact: false };
  return { values: mergeDicts(rows.map((d) => d.breakdowns?.[id])), exact: true };
}

/** ステータス/デバイス/地域などの内訳。戻り値 rows は [{key,value}] の降順。 */
export function dimFor(stats, name, range) {
  const total = stats?.dims?.[name] || [];
  if (!range) return { rows: total, exact: true };
  // 旧データから移行した期間は内訳を「期間全体の合算」でしか持たない。そこに掛かる範囲は合算値を出す
  if (stats.baselineThrough && range.from <= stats.baselineThrough) return { rows: total, exact: false };
  if ((stats.daily || []).length && !(stats.daily || []).some((d) => d.dims?.[name])) return { rows: total, exact: false };
  const merged = mergeDicts(filterDaily(stats, range).map((d) => d.dims?.[name]));
  const rows = Object.keys(merged).map((k) => ({ key: k, value: merged[k] })).sort((a, b) => b.value - a.value);
  return { rows, exact: true };
}

/** 時間帯別 (0-23時) のリクエスト数。 */
export function hourOfDayFor(stats, range) {
  if (!range) return stats?.hourly || Array(24).fill(0);
  const buckets = Array(24).fill(0);
  for (const h of filterHourly(stats, range)) {
    const hour = parseInt((h.time || '').slice(11, 13), 10);
    if (hour >= 0 && hour < 24) buckets[hour] += h.requests || 0;
  }
  return buckets;
}

/** 日次行を CSV にする。 */
/** 曜日 (月=0〜日=6) × 時刻 (0〜23) ごとのリクエスト数。時間単位のデータが無ければ全部 0。 */
export function weekdayHourFor(stats, range) {
  const m = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const r of filterHourly(stats, range)) {
    const t = r.time || '';
    const hour = parseInt(t.slice(11, 13), 10);
    const day = new Date(`${t.slice(0, 10)}T00:00:00Z`).getUTCDay();
    if (hour >= 0 && hour < 24 && !Number.isNaN(day)) m[(day + 6) % 7][hour] += r.requests || 0;
  }
  return m;
}

export function dailyToCsv(rows, app) {
  const head = ['date', ...app.metrics.map((m) => m.id), 'uus', 'requests', 'bytes', 'avg_latency_ms', 'cache_hit_rate'];
  const lines = rows.map((d) =>
    [d.date, ...app.metrics.map((m) => d.metrics?.[m.id] ?? 0), d.uus, d.requests, d.bytes, d.avg_latency_ms, d.cache_hit_rate].join(',')
  );
  return [head.join(','), ...lines].join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// 長期保存ストア (schema 3): index.json (月次ロールアップ) + YYYY-MM.json (その月の日次・時間別)
// 表示期間が DAY_MODE_MAX_DAYS 日以内なら月別ファイルを読んで日次で、超えるなら index の月次で描く。
// ---------------------------------------------------------------------------

export const DAY_MODE_MAX_DAYS = 400;

export function monthsBetween(from, to) {
  const out = [];
  let [y, m] = from.slice(0, 7).split('-').map(Number);
  const end = to.slice(0, 7);
  for (;;) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (key > end) break;
    out.push(key);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

/** 月別ドキュメントのロールアップを並べて index.json を作る。 */
export function buildIndex(app, docs, { min, max, baseline = null, lastUpdated = null }) {
  const sorted = [...docs].sort((a, b) => a.month.localeCompare(b.month));
  return {
    schema: 3,
    app: app.id,
    tz_offset_hours: app.tzOffsetHours,
    last_updated: lastUpdated || new Date().toISOString(),
    range: { min, max },
    ...(baseline ? { baseline } : {}),
    months: sorted.map((d) => d.month),
    all: { monthly: sorted.map((d) => d.all.rollup) },
    real_user: { monthly: sorted.map((d) => d.real_user.rollup) }
  };
}

/** 行の並びから、ビューが読む形 (schema 2 の stats と同じ形) を組み立てる。 */
function assemble(rows, hourlyRows, metricIds, { granularity, hourly, uuNote }) {
  const bdIds = new Set(rows.flatMap((r) => Object.keys(r.breakdowns || {})));
  return {
    granularity,
    summary: { ...summarizeRows(rows, metricIds), uuExact: false, uuNote },
    daily: rows,
    hourly_timeline: hourlyRows,
    hourly,
    breakdowns: Object.fromEntries([...bdIds].map((id) => [id, mergeDicts(rows.map((r) => r.breakdowns?.[id]))])),
    dims: Object.fromEntries(DIM_NAMES.map((name) => {
      const merged = mergeDicts(rows.map((r) => r.dims?.[name]));
      return [name, Object.keys(merged).map((k) => ({ key: k, value: merged[k] })).sort((a, b) => b.value - a.value)];
    }))
  };
}

/** 日次モード: 読み込んだ月別ドキュメントをつなげる。 */
export function statsFromMonthDocs(docs, category, metricIds) {
  const rows = docs.flatMap((d) => d[category].daily);
  const hourlyRows = docs.flatMap((d) => d[category].hourly_timeline);
  const hourly = Array(24).fill(0);
  for (const d of docs) d[category].rollup.hourly.forEach((n, i) => { hourly[i] += n; });
  return assemble(rows, hourlyRows, metricIds, { granularity: 'day', hourly, uuNote: '日次UUの合計（日跨ぎ重複あり）' });
}

/** 月次モード: index.json のロールアップだけで組み立てる (時間単位の推移は持たない)。 */
export function statsFromRollups(rollups, metricIds) {
  const hourly = Array(24).fill(0);
  for (const r of rollups) (r.hourly || []).forEach((n, i) => { hourly[i] += n; });
  return assemble(rollups, [], metricIds, { granularity: 'month', hourly, uuNote: '月間UUの合計（月跨ぎ重複あり）' });
}

/** 単一ファイル形式 (schema 2 / 旧形式) を月次モード用に月単位へまとめる。window は {from,to} か null (全期間)。 */
export function monthlyFromDaily(stats, metricIds, window) {
  const daily = filterDaily(stats, window);
  const byMonth = new Map();
  for (const d of daily) {
    const key = d.date.slice(0, 7);
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(d);
  }
  const rows = [...byMonth].map(([month, days]) => ({
    date: month,
    days: days.length,
    ...summarizeRows(days, metricIds),
    breakdowns: Object.fromEntries(
      [...new Set(days.flatMap((d) => Object.keys(d.breakdowns || {})))].map((id) => [id, mergeDicts(days.map((d) => d.breakdowns?.[id]))])
    ),
    dims: days.some((d) => d.dims)
      ? Object.fromEntries(DIM_NAMES.map((n) => [n, mergeDicts(days.map((d) => d.dims?.[n]))]))
      : undefined
  }));
  const out = assemble(rows, [], metricIds, { granularity: 'month', hourly: hourOfDayFor(stats, window), uuNote: '日次UUの合計（日跨ぎ重複あり）' });
  if (!window) {
    // 全期間なら、元データが持つ正確な合計値をそのまま使う
    out.summary = { ...stats.summary };
    out.breakdowns = stats.breakdowns;
    out.dims = stats.dims;
  } else if (!daily.some((d) => d.dims)) {
    out.dims = stats.dims;
    out.dimsAllTime = true; // 日次内訳を持たないデータ: 内訳は全期間の値
  }
  return out;
}

// ---------------------------------------------------------------------------
// 旧データからの移行 (baseline)
// 旧 logs_summary.json は、内訳 (ステータス/地域/パス等)・時間帯分布・重複を除いた UU を
// 「全期間の合算」でしか持たない。月には割れないので、index.json の baseline にそのまま保管し、
// 表示範囲が移行期間をすべて含むときに合算する。日次・時間別の行は月別ファイルに入れる。
//   baseline = { from, through, all: { uus, hourly, dims }, real_user: { ... } }
// ---------------------------------------------------------------------------

/** 行の集計値を、ロールアップと同じ形にまとめる (移行月の rollup 用)。 */
export function rollupFromDaily(month, days, metricIds) {
  return {
    date: month,
    days: days.length,
    ...summarizeRows(days, metricIds),
    breakdowns: Object.fromEntries(
      [...new Set(days.flatMap((d) => Object.keys(d.breakdowns || {})))].map((id) => [id, mergeDicts(days.map((d) => d.breakdowns?.[id]))])
    ),
    dims: Object.fromEntries(DIM_NAMES.map((n) => [n, mergeDicts(days.map((d) => d.dims?.[n]))])),
    hourly: Array(24).fill(0)
  };
}

/**
 * 切替月の合成: 既存ファイルの移行済みの日 (through 以前) を残し、新しい集計 (through より後) を足す。
 * 月間 UU は「移行分の日次 UU の合計 + 新しい分の月間 UU」になる。
 */
export function mergeCutoverMonth(existing, fresh, through, metricIds) {
  const out = { ...fresh };
  for (const cat of ['all', 'real_user']) {
    const keepDays = existing[cat].daily.filter((d) => d.date <= through);
    const keepHours = existing[cat].hourly_timeline.filter((h) => h.time.slice(0, 10) <= through);
    const legacy = rollupFromDaily(fresh.month, keepDays, metricIds);
    const cur = fresh[cat].rollup;
    const requests = legacy.requests + cur.requests;
    const weighted = (key) => (requests ? Math.round(((legacy[key] * legacy.requests + cur[key] * cur.requests) / requests) * 10) / 10 : 0);
    out[cat] = {
      rollup: {
        ...cur,
        days: legacy.days + cur.days,
        requests,
        uus: legacy.uus + cur.uus,
        bytes: legacy.bytes + cur.bytes,
        avg_latency_ms: weighted('avg_latency_ms'),
        cache_hit_rate: weighted('cache_hit_rate'),
        metrics: mergeDicts([legacy.metrics, cur.metrics]),
        breakdowns: Object.fromEntries(
          [...new Set([...Object.keys(legacy.breakdowns), ...Object.keys(cur.breakdowns)])].map((id) => [id, mergeDicts([legacy.breakdowns[id], cur.breakdowns[id]])])
        )
      },
      daily: [...keepDays, ...fresh[cat].daily],
      hourly_timeline: [...keepHours, ...fresh[cat].hourly_timeline]
    };
  }
  return out;
}

/**
 * 組み立てた stats に baseline を重ねる。window は表示範囲 {from,to}。
 * 移行した行は dims / hourly を持たない (ゼロ) ので、baseline を足しても二重には数えない。
 */
export function applyBaseline(stats, base, meta, window, dataMax) {
  if (!stats || !base || !window || window.to < meta.from || window.from > meta.through) return stats;
  const covers = window.from <= meta.from && window.to >= meta.through;
  const out = { ...stats, baselineThrough: meta.through };
  out.dims = Object.fromEntries(DIM_NAMES.map((name) => {
    const merged = mergeDicts([
      Object.fromEntries((base.dims?.[name] || []).map((r) => [r.key, r.value])),
      Object.fromEntries((stats.dims?.[name] || []).map((r) => [r.key, r.value]))
    ]);
    return [name, Object.keys(merged).map((k) => ({ key: k, value: merged[k] })).sort((a, b) => b.value - a.value)];
  }));
  if (!covers) {
    out.dimsAllTime = true; // 範囲が移行期間の一部だけ: 内訳は移行期間全体の合算を含む
    return out;
  }
  out.hourly = stats.hourly.map((n, i) => n + (base.hourly?.[i] || 0));
  // 移行期間より後のデータがまだ無ければ、旧データが持っていた「重複を除いた UU」をそのまま出せる
  if (dataMax <= meta.through) {
    out.summary = { ...stats.summary, uus: base.uus, uuExact: true };
  }
  return out;
}
