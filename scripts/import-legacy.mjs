#!/usr/bin/env node
// Webrium - 旧形式の要約 JSON (magimira_wordle_view の logs_summary.json) を長期保存ストアへ取り込む
//
//   node scripts/import-legacy.mjs <appId> [<URL またはファイル>] [--registry apps.json] [--out data/<appId>]
//
// 取り込み元を省略すると apps.json の data.legacyUrl を使う。何度実行してもよい (毎日実行して追従できる)。
//
// 欠損させないための扱い:
//   ・日次の行 (各指標・UU・転送量・応答速度・キャッシュ率・ゲーム結果などの内訳) -> 月別ファイルへそのまま
//   ・時間別の行 -> 月別ファイルへ。旧 JSON は古い時間別データを落としていくので、
//     既に取り込んだ行は旧 JSON から消えても残す (日付・時刻で突き合わせ、新しい値を優先)
//   ・全期間の合算でしか持っていない値 (ステータス/デバイス/OS/ブラウザ/地域/パス/参照元の内訳、
//     時間帯分布、重複を除いた UU) -> index.json の baseline にそのまま保管
// 旧 JSON に含まれるのは件数だけで、IP などの識別情報は元から無い。ここでも何も足さない。

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeApp, DIM_NAMES } from '../js/core/aggregate.js';
import { normalizeDataset, buildIndex, rollupFromDaily } from '../js/core/model.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flags = {};
const positional = [];
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) flags[args[i].slice(2)] = args[++i];
  else positional.push(args[i]);
}
const [appId, sourceArg] = positional;
if (!appId) {
  console.error('使い方: node scripts/import-legacy.mjs <appId> [<URL またはファイル>] [--registry apps.json] [--out <出力フォルダ>]');
  process.exit(1);
}

const registry = JSON.parse(readFileSync(resolve(root, flags.registry || 'apps.json'), 'utf8'));
const rawApp = registry.apps.find((a) => a.id === appId);
if (!rawApp) {
  console.error(`"${appId}" は登録されていません`);
  process.exit(1);
}
const app = normalizeApp(rawApp, registry);
const metricIds = app.metrics.map((m) => m.id);
const source = sourceArg || app.data?.legacyUrl;
if (!source) {
  console.error('取り込み元がありません。URL かファイルを渡すか、apps.json の data.legacyUrl を設定してください');
  process.exit(1);
}
const outDir = resolve(root, flags.out || join('data', appId));

let raw;
if (/^https?:\/\//.test(source)) {
  const res = await fetch(source);
  if (!res.ok) throw new Error(`${source} を取得できませんでした (HTTP ${res.status})`);
  raw = await res.json();
} else {
  raw = JSON.parse(readFileSync(resolve(source), 'utf8'));
}
if (!raw.all?.daily?.length || !raw.real_user?.daily?.length) {
  console.error('取り込み元に日次データがありません。中身が壊れている可能性があるので中止します (既存の出力は変更していません)');
  process.exit(1);
}
const data = normalizeDataset(raw, app);
const CATS = ['all', 'real_user'];

// 既存の月別ファイルを読む
mkdirSync(outDir, { recursive: true });
const existing = new Map(
  readdirSync(outDir).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)).map((f) => [f.slice(0, 7), JSON.parse(readFileSync(join(outDir, f), 'utf8'))])
);
for (const doc of existing.values()) {
  if (CATS.some((c) => doc[c].daily.some((d) => d.dims))) {
    console.error('このアプリは既にログからの集計 (scripts/aggregate.mjs) に切り替わっています。旧データの取り込みはもう不要です');
    process.exit(1);
  }
}

// 日付・時刻をキーに、既存の行へ新しい行を上書きで重ねる (旧 JSON から消えた行は残る)
const union = (oldRows, newRows, key) => {
  const map = new Map(oldRows.map((r) => [r[key], r]));
  for (const r of newRows) map.set(r[key], r);
  return [...map.values()].sort((a, b) => a[key].localeCompare(b[key]));
};

const months = new Set([...existing.keys(), ...data.all.daily.map((d) => d.date.slice(0, 7))]);
const docs = [];
let kept = 0;
for (const month of [...months].sort()) {
  const doc = { schema: 3, app: app.id, month, tz_offset_hours: app.tzOffsetHours, source: 'legacy' };
  for (const cat of CATS) {
    const prev = existing.get(month)?.[cat] || { daily: [], hourly_timeline: [] };
    const daily = union(prev.daily, data[cat].daily.filter((d) => d.date.startsWith(month)), 'date');
    const freshHours = data[cat].hourly_timeline.filter((h) => h.time.startsWith(month));
    const hourly = union(prev.hourly_timeline, freshHours, 'time');
    kept += hourly.length - freshHours.length;
    doc[cat] = { rollup: rollupFromDaily(month, daily, metricIds), daily, hourly_timeline: hourly };
  }
  writeFileSync(join(outDir, `${month}.json`), JSON.stringify(doc));
  docs.push(doc);
}

const days = docs.flatMap((d) => d.all.daily.map((r) => r.date));
const baseline = {
  source: 'legacy',
  imported_from: /^https?:\/\//.test(source) ? source : relative(root, resolve(source)),
  from: days[0],
  through: days[days.length - 1],
  ...Object.fromEntries(CATS.map((cat) => [cat, {
    uus: data[cat].summary.uus,
    hourly: data[cat].hourly,
    dims: Object.fromEntries(DIM_NAMES.map((n) => [n, data[cat].dims[n] || []]))
  }]))
};
const index = buildIndex(app, docs, { min: baseline.from, max: baseline.through, baseline, lastUpdated: raw.last_updated });
const indexPath = join(outDir, 'index.json');
// 中身が変わっていなければ書き換えない (定期実行で無駄なコミットを作らないため)
const next = JSON.stringify(index);
if (!existsSync(indexPath) || readFileSync(indexPath, 'utf8') !== next) writeFileSync(indexPath, next);

// 取り込み結果が旧 JSON の合計と一致するか照合する
const s = data.real_user.summary;
const sum = (fn) => index.real_user.monthly.reduce((a, m) => a + fn(m), 0);
const checks = [
  ['リクエスト', s.requests, sum((m) => m.requests)],
  ['転送量', s.bytes, sum((m) => m.bytes)],
  ...app.metrics.map((m) => [m.short, s.metrics[m.id], sum((r) => r.metrics[m.id] || 0)])
];
console.log(`${app.name} (${appId}) <- ${baseline.imported_from}`);
console.log(`  期間: ${baseline.from} 〜 ${baseline.through} (${index.months.length}か月 / ${days.length}日)`);
console.log(`  旧JSONの合計との照合: ${checks.map(([n, a, b]) => `${n} ${a === b ? '一致' : `不一致 (${a} vs ${b})`}`).join(' / ')}`);
console.log(`  旧JSONから既に消えていて、保存済みのため残した時間別の行: ${kept}`);
console.log(`  出力: ${relative(root, outDir)}/`);
if (checks.some(([, a, b]) => a !== b)) {
  console.error('  ※ 旧JSONが古い日次データを落とし始めている可能性があります (保存済みの行は残しています)');
}
