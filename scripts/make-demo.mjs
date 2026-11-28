#!/usr/bin/env node
// Webrium - デモ用の合成ログとデモ用レジストリ (apps.demo.json) を作る
//
//   node scripts/make-demo.mjs
//   node scripts/aggregate.mjs demo-quiz sample/logs/demo-quiz --registry apps.demo.json
//   node scripts/aggregate.mjs demo-gallery sample/logs/demo-gallery --registry apps.demo.json
//   -> http://localhost:8377/?registry=apps.demo.json
//
// 複数アプリを並べたときの横断ビューの見え方と、集計パイプラインの動作確認用。
// 実データではない (乱数で作った架空のアクセス)。本番の apps.json には影響しない。

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DAYS = Number(process.env.DEMO_DAYS) || 75; // DEMO_DAYS=3650 で 10 年分 (長期保存の検証用)
const END = Date.UTC(2026, 10, 27); // 2026-11-27 (UTC)

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const UAS = [
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', 46],
  ['Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', 24],
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 14],
  ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', 8],
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', 4],
  ['Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', 2],
  ['Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0', 2]
];
const BOT_UAS = ['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'curl/8.7.1', 'python-requests/2.32.3'];
const BOT_PATHS = ['/wp-login.php', '/.env', '/admin/', '/xmlrpc.php', '/robots.txt'];
const EDGES = [['NRT57-P2', 55], ['KIX50-C1', 30], ['HKG62-C1', 4], ['SEA900-P1', 3], ['ICN57-P1', 3], ['LAX50-P4', 3], ['FRA56-P5', 2]];
const HOUR_WEIGHT = [5, 3, 2, 1, 1, 1, 2, 4, 5, 4, 4, 5, 7, 5, 5, 5, 5, 6, 7, 8, 9, 10, 9, 7];

function pick(rand, weighted) {
  const total = weighted.reduce((a, [, w]) => a + w, 0);
  let x = rand() * total;
  for (const [value, w] of weighted) if ((x -= w) < 0) return value;
  return weighted[0][0];
}

const DEMOS = [
  {
    seed: 11,
    config: {
      id: 'demo-quiz', name: 'デモ: 曲名クイズ', demo: true,
      description: '合成データ (架空のアクセス)',
      data: { url: 'data/demo-quiz/index.json' },
      internalDomains: ['quiz.example.com'],
      validPaths: ['/', '/index.html', '/app.js', '/style.css', '/api/answer'],
      metrics: [
        { id: 'pvs', label: 'ページビュー (PV)', short: 'PV', hint: 'トップ読込数', role: 'pv', match: { paths: ['/', '/index.html'] } },
        { id: 'answers', label: '回答数', short: '回答', hint: '回答の送信数', match: { pathPrefix: '/api/answer', status: '200' } }
      ],
      breakdowns: [
        { id: 'result', metric: 'answers', keys: [{ key: 'true', label: '正解' }, { key: 'false', label: '不正解' }], cases: [{ param: 'correct', allow: ['true', 'false'] }] },
        { id: 'level', metric: 'answers', keys: [{ key: 'easy', label: 'かんたん' }, { key: 'normal', label: 'ふつう' }, { key: 'hard', label: 'むずかしい' }], cases: [{ param: 'level', lowercase: true, allow: ['easy', 'normal', 'hard'], missing: 'normal' }] }
      ],
      sections: [{
        title: 'クイズ結果',
        charts: [
          { type: 'share', breakdown: 'result', title: '正答率', subtitle: '正解 vs 不正解', groups: [{ label: '正解', keys: ['true'] }, { label: '不正解', keys: ['false'] }] },
          { type: 'bars', breakdown: 'level', title: '難易度別の回答数', subtitle: 'level パラメータ別' }
        ]
      }]
    },
    host: 'quiz.example.com',
    sessions: (day, rand) => Math.round((60 + (day / DAYS) * 165) * (0.75 + rand() * 0.5)), // 右肩上がり
    referrers: [['-', 40], ['https://t.co/abc', 35], ['https://www.google.com/', 15], ['https://quiz.example.com/', 10]],
    visit(rand, emit) {
      emit('/', '-', 4200);
      emit('/app.js', '-', 38000);
      emit('/style.css', '-', 6100);
      const answers = Math.floor(rand() * 6);
      const level = pick(rand, [['easy', 5], ['normal', 3], ['hard', 2]]);
      const pCorrect = { easy: 0.8, normal: 0.6, hard: 0.35 }[level];
      for (let i = 0; i < answers; i++) emit('/api/answer', `correct=${rand() < pCorrect}&level=${level}`, 310);
    }
  },
  {
    seed: 29,
    config: {
      id: 'demo-gallery', name: 'デモ: イラスト倉庫', demo: true,
      description: '合成データ (架空のアクセス)',
      data: { url: 'data/demo-gallery/index.json' },
      internalDomains: ['gallery.example.com'],
      validPathPrefixes: ['/img/', '/dl/'],
      validPaths: ['/', '/index.html', '/gallery.html', '/about.html', '/main.js', '/main.css'],
      metrics: [
        { id: 'pvs', label: 'ページビュー (PV)', short: 'PV', hint: 'HTMLページの読込数', role: 'pv', match: { pathSuffix: ['/', '.html'] } },
        { id: 'downloads', label: 'ダウンロード数', short: 'DL', hint: '/dl/ 配下の取得数', match: { pathPrefix: '/dl/', status: '200' } }
      ]
    },
    host: 'gallery.example.com',
    sessions: (day, rand) => Math.round((150 - (day / DAYS) * 37 + (day % 7 >= 5 ? 60 : 0)) * (0.8 + rand() * 0.4)), // 週末に山
    referrers: [['-', 30], ['https://www.pixiv.net/', 25], ['https://t.co/xyz', 20], ['https://www.google.com/', 15], ['https://gallery.example.com/', 10]],
    visit(rand, emit) {
      emit('/', '-', 5200);
      emit('/main.js', '-', 21000);
      emit('/main.css', '-', 4800);
      if (rand() < 0.7) {
        emit('/gallery.html', '-', 9100);
        const imgs = 2 + Math.floor(rand() * 6);
        for (let i = 0; i < imgs; i++) emit(`/img/${1 + Math.floor(rand() * 40)}.webp`, '-', 180000 + Math.floor(rand() * 240000));
        if (rand() < 0.25) emit(`/dl/${1 + Math.floor(rand() * 40)}.png`, '-', 2400000);
      }
      if (rand() < 0.12) emit('/about.html', '-', 3000);
    }
  }
];

const FIELDS = 'date time x-edge-location sc-bytes c-ip cs-method cs(Host) cs-uri-stem sc-status cs(Referer) cs(User-Agent) cs-uri-query cs(Cookie) x-edge-result-type x-edge-request-id x-host-header cs-protocol cs-bytes time-taken';

const only = process.env.DEMO_ONLY; // 例: DEMO_ONLY=demo-quiz で 1 件だけ作り直す
for (const demo of DEMOS) {
  if (only && demo.config.id !== only) continue;
  const rand = rng(demo.seed);
  const dir = join(root, 'sample', 'logs', demo.config.id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  let total = 0;

  for (let day = 0; day < DAYS; day++) {
    const dayStart = END - (DAYS - 1 - day) * 86400000;
    const lines = [];
    const push = (ts, ip, ua, edge, path, query, status, bytes, referer) => {
      const iso = new Date(ts).toISOString();
      const result = status === '200' ? (rand() < 0.62 ? 'Hit' : 'Miss') : 'Error';
      lines.push([ts, [
        iso.slice(0, 10), iso.slice(11, 19), edge, bytes, ip, 'GET', 'd111111abcdef8.cloudfront.net', path, status,
        referer, encodeURIComponent(ua), query, '-', result, 'req' + Math.floor(rand() * 1e9), demo.host, 'https', 420,
        (result === 'Hit' ? 0.002 + rand() * 0.01 : 0.04 + rand() * 0.2).toFixed(3)
      ].join('\t')]);
    };

    const sessions = demo.sessions(day, rand);
    for (let s = 0; s < sessions; s++) {
      // リピーターが出るよう、IP は約 12 万件のプールから引く
      const ip = `203.${Math.floor(rand() * 40)}.${Math.floor(rand() * 250)}.${Math.floor(rand() * 250)}`.replace(/\.(\d+)$/, (m, d) => `.${d % 12}`);
      const ua = pick(rand, UAS);
      const edge = pick(rand, EDGES);
      const hour = pick(rand, HOUR_WEIGHT.map((w, h) => [h, w]));
      // JST の時間帯で山を作る (ログは UTC なので 9 時間戻す)
      let ts = dayStart + ((hour - 9 + 24) % 24) * 3600000 + Math.floor(rand() * 3600000);
      const referer = pick(rand, demo.referrers);
      let first = true;
      demo.visit(rand, (path, query, bytes) => {
        push(ts, ip, ua, edge, path, query, '200', bytes, first ? referer : `https://${demo.host}/`);
        first = false;
        ts += 400 + Math.floor(rand() * 20000);
      });
    }
    const bots = 15 + Math.floor(rand() * 25);
    for (let b = 0; b < bots; b++) {
      push(dayStart + Math.floor(rand() * 86400000), `198.51.100.${Math.floor(rand() * 60)}`, BOT_UAS[Math.floor(rand() * BOT_UAS.length)],
        'IAD89-C1', BOT_PATHS[Math.floor(rand() * BOT_PATHS.length)], '-', rand() < 0.2 ? '200' : '403', 520, '-');
    }

    lines.sort((a, b) => a[0] - b[0]);
    const name = `E1DEMO.${new Date(dayStart).toISOString().slice(0, 10)}.log.gz`;
    writeFileSync(join(dir, name), gzipSync(`#Version: 1.0\n#Fields: ${FIELDS}\n${lines.map((l) => l[1]).join('\n')}\n`));
    total += lines.length;
  }
  console.log(`${demo.config.id}: ${DAYS}ファイル / ${total.toLocaleString()}行 -> sample/logs/${demo.config.id}`);
}

const registry = JSON.parse(readFileSync(join(root, 'apps.json'), 'utf8'));
writeFileSync(join(root, 'apps.demo.json'), JSON.stringify({ ...registry, apps: [...registry.apps, ...DEMOS.map((d) => d.config)] }, null, 2) + '\n');
console.log('apps.demo.json を書き出しました (apps.json + デモ 2 件)');
