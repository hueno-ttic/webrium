// Webrium - CloudFront アクセスログ集計コア
// ブラウザ (ログのドラッグ&ドロップ / S3 同期) と Node (scripts/aggregate.mjs) の両方で使う。
// アプリ固有の指標はすべて apps.json の定義 (metrics / breakdowns) から決まり、ここにはアプリ名を書かない。

export const DIM_NAMES = ['status_codes', 'paths', 'referrers', 'edges', 'os', 'browsers', 'devices'];

// 内訳の上限 (JSON サイズを抑える)。日次行 / 月次ロールアップ / 単一データセットの合計。
const DAILY_DIM_LIMIT = { paths: 50, referrers: 30, edges: 30 };
const MONTHLY_DIM_LIMIT = { paths: 100, referrers: 50, edges: 50 };
const TOTAL_DIM_LIMIT = 100;

export const BOT_KEYWORDS = [
  'bot', 'spider', 'crawler', 'yahoo', 'semrush', 'ahrefs', 'baidu', 'yandex',
  'curl', 'wget', 'python', 'go-http', 'http', 'scan', 'headless', 'monitoring',
  'uptime', 'client', 'security', 'inspect', 'wordpress', 'php'
];

// CloudFront エッジロケーション (IATA 空港コード) -> 表示名
const EDGE_NAMES = {
  NRT: 'Tokyo (Narita), Japan', HND: 'Tokyo (Haneda), Japan', KIX: 'Osaka, Japan', ITM: 'Osaka, Japan',
  ICN: 'Seoul, South Korea', TPE: 'Taipei, Taiwan', HKG: 'Hong Kong', SIN: 'Singapore',
  BKK: 'Bangkok, Thailand', KUL: 'Kuala Lumpur, Malaysia', CGK: 'Jakarta, Indonesia', MNL: 'Manila, Philippines',
  SGN: 'Ho Chi Minh City, Vietnam', HAN: 'Hanoi, Vietnam', SYD: 'Sydney, Australia', MEL: 'Melbourne, Australia',
  PER: 'Perth, Australia', AKL: 'Auckland, New Zealand', BOM: 'Mumbai, India', DEL: 'New Delhi, India',
  MAA: 'Chennai, India', BLR: 'Bangalore, India', HYD: 'Hyderabad, India', CCU: 'Kolkata, India',
  DXB: 'Dubai, UAE', FJR: 'Fujairah, UAE', BAH: 'Manama, Bahrain', TLV: 'Tel Aviv, Israel',
  LHR: 'London, UK', MAN: 'Manchester, UK', DUB: 'Dublin, Ireland', CDG: 'Paris, France',
  MRS: 'Marseille, France', FRA: 'Frankfurt, Germany', MUC: 'Munich, Germany', DUS: 'Dusseldorf, Germany',
  TXL: 'Berlin, Germany', BER: 'Berlin, Germany', HAM: 'Hamburg, Germany', AMS: 'Amsterdam, Netherlands',
  BRU: 'Brussels, Belgium', ZRH: 'Zurich, Switzerland', VIE: 'Vienna, Austria', MXP: 'Milan, Italy',
  FCO: 'Rome, Italy', MAD: 'Madrid, Spain', BCN: 'Barcelona, Spain', LIS: 'Lisbon, Portugal',
  ARN: 'Stockholm, Sweden', CPH: 'Copenhagen, Denmark', OSL: 'Oslo, Norway', HEL: 'Helsinki, Finland',
  WAW: 'Warsaw, Poland', PRG: 'Prague, Czechia', BUD: 'Budapest, Hungary', OTP: 'Bucharest, Romania',
  SOF: 'Sofia, Bulgaria', ATH: 'Athens, Greece', IST: 'Istanbul, Turkey',
  IAD: 'Washington D.C., US', JFK: 'New York, US', EWR: 'Newark, US', BOS: 'Boston, US',
  PHL: 'Philadelphia, US', ATL: 'Atlanta, US', MIA: 'Miami, US', ORD: 'Chicago, US',
  DFW: 'Dallas, US', IAH: 'Houston, US', DEN: 'Denver, US', PHX: 'Phoenix, US',
  LAX: 'Los Angeles, US', SFO: 'San Francisco, US', SJC: 'San Jose, US', SEA: 'Seattle, US',
  PDX: 'Portland, US', HIO: 'Hillsboro, US', SLC: 'Salt Lake City, US', MSP: 'Minneapolis, US',
  DTW: 'Detroit, US', CMH: 'Columbus, US', BNA: 'Nashville, US', TPA: 'Tampa, US',
  YVR: 'Vancouver, Canada', YYZ: 'Toronto, Canada', YUL: 'Montreal, Canada',
  QRO: 'Queretaro, Mexico', GRU: 'Sao Paulo, Brazil', GIG: 'Rio de Janeiro, Brazil', EZE: 'Buenos Aires, Argentina',
  SCL: 'Santiago, Chile', BOG: 'Bogota, Colombia', LIM: 'Lima, Peru',
  JNB: 'Johannesburg, South Africa', CPT: 'Cape Town, South Africa', NBO: 'Nairobi, Kenya', LOS: 'Lagos, Nigeria',
  PVG: 'Shanghai, China', BJS: 'Beijing, China', PEK: 'Beijing, China', CAN: 'Guangzhou, China', SZX: 'Shenzhen, China'
};

// #Fields ヘッダーが無いログ用の、CloudFront 標準ログの既定フィールド順
const DEFAULT_FIELDS = [
  'date', 'time', 'x-edge-location', 'sc-bytes', 'c-ip', 'cs-method', 'cs(Host)', 'cs-uri-stem',
  'sc-status', 'cs(Referer)', 'cs(User-Agent)', 'cs-uri-query', 'cs(Cookie)', 'x-edge-result-type',
  'x-edge-request-id', 'x-host-header', 'cs-protocol', 'cs-bytes', 'time-taken'
];

const DEFAULT_METRICS = [
  { id: 'pvs', label: 'ページビュー (PV)', short: 'PV', hint: 'HTMLページの読込数', role: 'pv', match: { pathSuffix: ['/', '.html'] } }
];

const asArray = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

/** apps.json の 1 エントリに既定値を補う。 */
export function normalizeApp(app, defaults = {}) {
  const metrics = (app.metrics && app.metrics.length ? app.metrics : DEFAULT_METRICS).map((m) => ({
    short: m.label, hint: '', uu: true, ...m
  }));
  return {
    description: '',
    internalDomains: [],
    breakdowns: [],
    sections: [],
    ...app,
    name: app.name || app.id,
    tzOffsetHours: app.tzOffsetHours ?? defaults.tzOffsetHours ?? 9,
    metrics
  };
}

/** アプリの「PV」に当たる指標 (横断ビューの共通指標)。 */
export function pvMetricOf(app) {
  return app.metrics.find((m) => m.role === 'pv') || app.metrics.find((m) => m.id === 'pvs') || app.metrics[0];
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

function parseQuery(query) {
  const out = {};
  if (!query || query === '-') return out;
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const key = eq === -1 ? pair : pair.slice(0, eq);
    if (key in out) continue;
    out[key] = eq === -1 ? '' : safeDecode(pair.slice(eq + 1));
  }
  return out;
}

/** match ルール: { paths, pathPrefix, pathSuffix, status, query } をすべて満たせば true。 */
export function matchRule(rule, req) {
  if (!rule) return true;
  if (rule.paths && !asArray(rule.paths).includes(req.path)) return false;
  if (rule.pathPrefix && !asArray(rule.pathPrefix).some((p) => req.path.startsWith(p))) return false;
  if (rule.pathSuffix && !asArray(rule.pathSuffix).some((p) => req.path.endsWith(p))) return false;
  if (rule.status && !asArray(rule.status).map(String).includes(req.status)) return false;
  if (rule.query) {
    for (const [k, v] of Object.entries(rule.query)) {
      if (v === true ? !(k in req.query) : req.query[k] !== String(v)) return false;
    }
  }
  return true;
}

/** breakdown の cases を上から評価し、最初に when が合ったケースで値を決める。 */
function breakdownValue(bd, req) {
  for (const c of bd.cases || []) {
    if (!matchRule(c.when, req)) continue;
    if (c.value !== undefined) return String(c.value);
    let v = req.query[c.param];
    if (v === undefined || v === '') return c.missing ?? null;
    if (c.lowercase) v = v.toLowerCase();
    if (c.allow && !c.allow.map(String).includes(v)) return c.otherwise ?? null;
    return v;
  }
  return null;
}

export function parseUA(uaString) {
  if (!uaString || uaString === '-') return ['Unknown', 'Unknown', 'Unknown'];
  const ua = safeDecode(uaString).toLowerCase();

  let os = 'Other';
  if (ua.includes('windows')) os = 'Windows';
  else if (ua.includes('ipad')) os = 'iOS (iPad)';
  else if (ua.includes('iphone')) os = 'iOS (iPhone)';
  else if (ua.includes('macintosh') || ua.includes('mac os x')) os = 'macOS';
  else if (ua.includes('android')) os = 'Android';
  else if (ua.includes('linux')) os = 'Linux';

  let browser = 'Other';
  if (ua.includes('edge') || ua.includes('edg/')) browser = 'Edge';
  else if (ua.includes('chrome') || ua.includes('crios')) browser = 'Chrome';
  else if (ua.includes('firefox') || ua.includes('fxios')) browser = 'Firefox';
  else if (ua.includes('safari') && ua.includes('applewebkit')) browser = 'Safari';

  let device = 'Desktop';
  if (ua.includes('mobi') || ua.includes('iphone') || ua.includes('ipod')) device = 'Mobile';
  else if (ua.includes('ipad') || (ua.includes('android') && !ua.includes('mobile'))) device = 'Tablet';

  return [os, browser, device];
}

export function parseReferer(refererString, internalDomains = []) {
  if (!refererString || refererString === '-') return 'Direct';
  const match = safeDecode(refererString).match(/^https?:\/\/([^/]+)/);
  if (!match) return 'Other';
  const domain = match[1].toLowerCase();
  if (internalDomains.includes(domain)) return 'Internal';
  if (domain.includes('twitter.com') || domain.includes('t.co')) return 'X (Twitter)';
  if (domain.includes('github.com')) return 'GitHub';
  if (domain.includes('google.')) return 'Google Search';
  if (domain.includes('yahoo.')) return 'Yahoo Search';
  return domain;
}

export function edgeName(edgeCode) {
  if (!edgeCode || edgeCode === '-') return 'Unknown';
  const iata = edgeCode.slice(0, 3).toUpperCase();
  return EDGE_NAMES[iata] || `Edge ${iata}`;
}

/** UA が無い / ボット系キーワードを含む / アプリの正規パス以外へのアクセスはボット扱い。 */
export function isBotRequest(path, uaString, app) {
  if (!uaString || uaString === '-') return true;
  const ua = safeDecode(uaString).toLowerCase();
  if (BOT_KEYWORDS.some((kw) => ua.includes(kw))) return true;
  if (app.validPaths || app.validPathPrefixes) {
    const clean = path.split('?')[0];
    const exact = (app.validPaths || []).includes(clean);
    const prefixed = (app.validPathPrefixes || []).some((p) => clean.startsWith(p));
    if (!exact && !prefixed) return true;
  }
  return false;
}

const inc = (obj, key, val = 1) => { obj[key] = (obj[key] || 0) + val; };
const round1 = (n) => Math.round(n * 10) / 10;

function newCounters() {
  return { r: 0, b: 0, t: 0, h: 0, m: 0, u: 0, ips: new Set(), mt: {} };
}

function newDay() {
  const d = newCounters();
  d.bd = {};
  d.dims = Object.fromEntries(DIM_NAMES.map((n) => [n, {}]));
  d.hours = {};
  return d;
}

function sortDict(dict, limit) {
  const rows = Object.keys(dict).map((k) => ({ key: k, value: dict[k] })).sort((a, b) => b.value - a.value);
  return limit ? rows.slice(0, limit) : rows;
}

function topDict(dict, limit) {
  if (!limit || Object.keys(dict).length <= limit) return dict;
  return Object.fromEntries(sortDict(dict, limit).map((r) => [r.key, r.value]));
}

/**
 * 集計器を作る。
 *
 * プライバシー: IP アドレスは UU (ユニーク数) を数えるためだけに、集計中のメモリ上の Set に入れる。
 * finalize() / finalizeMonths() の出力に含まれるのは件数だけで、IP・そのハッシュ・UA の生文字列・
 * クエリ文字列など、個人や端末を識別できる値は一切出力しない。集計器の状態を保存する手段も持たない。
 *
 * @param app   normalizeApp 済みのアプリ定義
 * @param opts  after: この日付 (YYYY-MM-DD) 以前の行は集計しない (旧データから移行済みの期間を二重に数えないため)
 */
export function createAccumulator(app, { after = null } = {}) {
  let rawFirstDate = null; // after で捨てた行も含めた、ログの最初の日付
  // months[YYYY-MM] は月間 UU を数えるための Set だけを持つ (他の月次値は日次から合算する)
  const cats = { all: { days: {}, months: {}, monthCounts: {} }, real_user: { days: {}, months: {}, monthCounts: {} } };
  const uuOf = (c) => (app.uu ? c.u : c.ips.size);
  const tzMs = app.tzOffsetHours * 3600 * 1000;
  const uuMetrics = app.metrics.filter((m) => m.uu !== false).map((m) => m.id);
  // app.uu があるアプリは、IP を一切使わずに UU を数える。アプリ側が「その端末で今日 (今月) 初めての
  // アクセス」のときだけ送る合図 (識別子を含まないリクエスト) の件数を、そのまま日次 / 月間 UU とする。
  const uuByBeacon = Boolean(app.uu);

  const emptyMetrics = () => Object.fromEntries(app.metrics.map((m) => [m.id, 0]));
  const emptyBreakdown = (bd) => Object.fromEntries((bd.keys || []).map((k) => [String(k.key), 0]));

  function record(cat, rec) {
    const day = (cat.days[rec.date] ||= newDay());
    const hour = (day.hours[rec.hour] ||= newCounters());
    for (const c of [day, hour]) {
      c.r++;
      c.b += rec.bytes;
      c.t += rec.time;
      if (rec.hit) c.h++; else c.m++;
      for (const id of rec.metrics) inc(c.mt, id);
      if (uuByBeacon) { if (rec.uuDaily) c.u++; } else if (rec.countsForUU) c.ips.add(rec.ip);
    }
    const month = rec.date.slice(0, 7);
    if (uuByBeacon) { if (rec.uuMonthly) cat.monthCounts[month] = (cat.monthCounts[month] || 0) + 1; }
    else if (rec.countsForUU) (cat.months[month] ||= new Set()).add(rec.ip);
    for (const [id, value] of rec.breakdowns) inc((day.bd[id] ||= {}), value);
    for (const name of DIM_NAMES) inc(day.dims[name], rec.dims[name]);
  }

  function addLogText(text) {
    // #Fields ヘッダーが無いログは、アプリ定義の logs.fields (記録項目を絞ったログ用)、無ければ標準の並びで読む
    const fallback = app.logs?.fields || DEFAULT_FIELDS;
    let fieldMap = Object.fromEntries(fallback.map((f, i) => [f, i]));
    let fieldCount = app.logs?.fields ? fallback.length : 0; // 標準の並びを仮定する間は列数チェックを緩める
    let rows = 0;

    for (const rawLine of text.split('\n')) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('#Fields:')) {
        const fields = line.split(/\s+/).slice(1);
        fieldMap = Object.fromEntries(fields.map((f, i) => [f, i]));
        fieldCount = fields.length;
        continue;
      }
      if (line.startsWith('#')) continue;

      const tokens = line.split('\t');
      if (tokens.length < (fieldCount || 12)) continue;
      const get = (f) => (fieldMap[f] !== undefined && tokens[fieldMap[f]] !== undefined ? tokens[fieldMap[f]] : '-');

      const dateVal = get('date');
      const timeVal = get('time');
      const path = get('cs-uri-stem');
      const status = get('sc-status');
      const ua = get('cs(User-Agent)');
      const resultType = get('x-edge-result-type');

      // ログは UTC。アプリのタイムゾーンに寄せて日付・時間帯を決める
      let date = dateVal;
      let hourNum = parseInt(timeVal.split(':')[0], 10) || 0;
      const ts = Date.parse(`${dateVal}T${timeVal}Z`);
      if (!Number.isNaN(ts)) {
        const local = new Date(ts + tzMs);
        date = local.toISOString().slice(0, 10);
        hourNum = local.getUTCHours();
      }

      if (!rawFirstDate || date < rawFirstDate) rawFirstDate = date;
      if (after && date <= after) continue;

      const req = { path, status, query: parseQuery(get('cs-uri-query')) };
      const metrics = app.metrics.filter((m) => matchRule(m.match, req)).map((m) => m.id);
      const breakdowns = [];
      for (const bd of app.breakdowns) {
        if (bd.metric && !metrics.includes(bd.metric)) continue;
        const value = breakdownValue(bd, req);
        if (value !== null) breakdowns.push([bd.id, value]);
      }
      const [os, browser, device] = parseUA(ua);

      const rec = {
        date,
        hour: String(hourNum).padStart(2, '0'),
        bytes: parseInt(get('sc-bytes'), 10) || 0,
        time: parseFloat(get('time-taken')) || 0,
        hit: resultType === 'Hit' || resultType === 'RefreshHit',
        ip: uuByBeacon ? null : get('c-ip'), // UU を合図で数えるアプリでは IP を読みもしない
        metrics,
        countsForUU: metrics.some((id) => uuMetrics.includes(id)),
        uuDaily: uuByBeacon && matchRule(app.uu.daily, req),
        uuMonthly: uuByBeacon && matchRule(app.uu.monthly, req),
        breakdowns,
        dims: {
          status_codes: status,
          paths: path,
          referrers: parseReferer(get('cs(Referer)'), app.internalDomains),
          edges: edgeName(get('x-edge-location')),
          os,
          browsers: browser,
          devices: device
        }
      };

      record(cats.all, rec);
      if (!isBotRequest(path, ua, app)) record(cats.real_user, rec);
      rows++;
    }
    return rows;
  }

  const rates = (c) => ({
    avg_latency_ms: c.r > 0 ? round1((c.t / c.r) * 1000) : 0,
    cache_hit_rate: c.h + c.m > 0 ? round1((c.h / (c.h + c.m)) * 100) : 0
  });

  function addInto(total, day) {
    total.r += day.r; total.b += day.b; total.t += day.t; total.h += day.h; total.m += day.m;
    for (const [id, n] of Object.entries(day.mt)) inc(total.mt, id, n);
    for (const [id, dict] of Object.entries(day.bd)) {
      total.bd[id] ||= {};
      for (const [k, n] of Object.entries(dict)) inc(total.bd[id], k, n);
    }
    for (const name of DIM_NAMES) {
      for (const [k, n] of Object.entries(day.dims[name])) inc(total.dims[name], k, n);
    }
  }

  const newTotal = () => {
    const total = newDay();
    for (const bd of app.breakdowns) total.bd[bd.id] = emptyBreakdown(bd);
    return total;
  };

  const dayRow = (date, day) => ({
    date,
    requests: day.r,
    uus: uuOf(day),
    bytes: day.b,
    ...rates(day),
    metrics: { ...emptyMetrics(), ...day.mt },
    breakdowns: Object.fromEntries(app.breakdowns.map((bd) => [bd.id, { ...emptyBreakdown(bd), ...(day.bd[bd.id] || {}) }])),
    dims: Object.fromEntries(DIM_NAMES.map((n) => [n, topDict(day.dims[n], DAILY_DIM_LIMIT[n])]))
  });

  /** その日の時間別行を返し、hourly (0-23時のリクエスト数) にも加算する。 */
  const hourRows = (date, day, hourly) =>
    Object.keys(day.hours).sort().map((hour) => {
      const h = day.hours[hour];
      hourly[parseInt(hour, 10)] += h.r;
      return {
        time: `${date} ${hour}:00`,
        requests: h.r,
        uus: uuOf(h),
        bytes: h.b,
        ...rates(h),
        metrics: { ...emptyMetrics(), ...h.mt }
      };
    });

  function finalizeCategory(cat) {
    const total = newTotal();
    const hourly = Array(24).fill(0);
    const daily = [];
    const hourlyTimeline = [];

    for (const date of Object.keys(cat.days).sort()) {
      const day = cat.days[date];
      addInto(total, day);
      for (const ip of day.ips) total.ips.add(ip);
      daily.push(dayRow(date, day));
      hourlyTimeline.push(...hourRows(date, day, hourly));
    }

    return {
      summary: {
        requests: total.r,
        uus: app.uu ? Object.values(cat.days).reduce((a, d) => a + d.u, 0) : total.ips.size,
        bytes: total.b,
        ...rates(total),
        metrics: { ...emptyMetrics(), ...total.mt }
      },
      daily,
      hourly_timeline: hourlyTimeline,
      hourly,
      breakdowns: total.bd,
      dims: Object.fromEntries(DIM_NAMES.map((n) => [n, sortDict(total.dims[n], TOTAL_DIM_LIMIT)]))
    };
  }

  /** 1 つのデータセットにまとめる (ブラウザでのログ取込用)。 */
  function finalize() {
    return {
      schema: 2,
      app: app.id,
      tz_offset_hours: app.tzOffsetHours,
      last_updated: new Date().toISOString(),
      all: finalizeCategory(cats.all),
      real_user: finalizeCategory(cats.real_user)
    };
  }

  function finalizeMonthCategory(cat, month) {
    const total = newTotal();
    const hourly = Array(24).fill(0);
    const daily = [];
    const hourlyTimeline = [];
    for (const date of Object.keys(cat.days).filter((d) => d.startsWith(month)).sort()) {
      const day = cat.days[date];
      addInto(total, day);
      daily.push(dayRow(date, day));
      hourlyTimeline.push(...hourRows(date, day, hourly));
    }
    return {
      // 月次ロールアップ。index.json にはこれだけを並べ、長期間の表示に使う
      rollup: {
        date: month,
        days: daily.length,
        requests: total.r,
        uus: app.uu ? cat.monthCounts[month] || 0 : cat.months[month]?.size || 0, // 月間ユニーク (月内の重複を除いた件数)
        bytes: total.b,
        ...rates(total),
        metrics: { ...emptyMetrics(), ...total.mt },
        breakdowns: total.bd,
        dims: Object.fromEntries(DIM_NAMES.map((n) => [n, topDict(total.dims[n], MONTHLY_DIM_LIMIT[n])])),
        hourly
      },
      daily,
      hourly_timeline: hourlyTimeline
    };
  }

  /**
   * 月ごとのドキュメント { 'YYYY-MM': doc } を返す (長期保存用。scripts/aggregate.mjs が月別ファイルに書く)。
   * firstDate は読んだログの最初の日付 (その月のログが月初から揃っているかの判定に使う)。
   */
  function finalizeMonths() {
    const dates = Object.keys(cats.all.days).sort();
    const months = [...new Set(dates.map((d) => d.slice(0, 7)))];
    const docs = {};
    for (const month of months) {
      docs[month] = {
        schema: 3,
        app: app.id,
        month,
        tz_offset_hours: app.tzOffsetHours,
        all: finalizeMonthCategory(cats.all, month),
        real_user: finalizeMonthCategory(cats.real_user, month)
      };
    }
    return { docs, firstDate: rawFirstDate, lastDate: dates[dates.length - 1] || null };
  }

  return { addLogText, finalize, finalizeMonths };
}
