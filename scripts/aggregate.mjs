#!/usr/bin/env node
// Webrium - CloudFront アクセスログ -> 長期保存用の統計データ (data/<appId>/)
//
//   node scripts/aggregate.mjs <appId> <ログのフォルダ> [--registry apps.json] [--out data/<appId>]
//
// 出力 (どれも件数だけの統計。IP・そのハッシュ・UA の生文字列など個人や端末を識別できる値は書かない):
//   data/<appId>/index.json     月次ロールアップの一覧 (10 年でも 120 行)。長期間の表示はこれだけで描ける
//   data/<appId>/YYYY-MM.json   その月の日次・時間別・内訳。月が終わって確定したら二度と書き換えない
//
// 状態ファイルは持たない。毎回フォルダ内のログを読み直し、UU は実行中のメモリ上でだけ数える。
// そのため「月を確定できる」のは、その月のログが月初から揃っているときだけ:
//   ・ログが月初より前から揃っている月         -> 再集計して上書き (当月と、保持期間内の過去月)
//   ・ログは月の途中からだが、出力済みの全日を件数で下回らない -> 上書き (計測を始めた最初の月)
//   ・それ以外で既に出力済み                   -> 触らない (ログが期限切れになった確定済みの月)
// S3 側のログ保持期間は 62 日以上にしておくと、月が終わったあと必ずもう一度、全日分で再集計される。

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createAccumulator, normalizeApp } from '../js/core/aggregate.js';
import { buildIndex, mergeCutoverMonth, shiftDate } from '../js/core/model.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flags = {};
const positional = [];
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) flags[args[i].slice(2)] = args[++i];
  else positional.push(args[i]);
}
const [appId, logsDir] = positional;
if (!appId || !logsDir) {
  console.error('使い方: node scripts/aggregate.mjs <appId> <ログのフォルダ> [--registry apps.json] [--out <出力フォルダ>]');
  process.exit(1);
}

const registryPath = resolve(root, flags.registry || 'apps.json');
const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
const rawApp = registry.apps.find((a) => a.id === appId);
if (!rawApp) {
  console.error(`"${appId}" は ${relative(root, registryPath)} に登録されていません (登録済み: ${registry.apps.map((a) => a.id).join(', ')})`);
  process.exit(1);
}
const app = normalizeApp(rawApp, registry);
const outDir = resolve(root, flags.out || join('data', appId));

function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return listFiles(p);
    return /\.(gz|log|txt)$/.test(e.name) ? [p] : [];
  });
}

// 旧データから移行済みの期間 (baseline) があれば、その最終日までは数え直さない
const indexPath = join(outDir, 'index.json');
const baseline = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')).baseline || null : null;
const after = baseline?.through || null;

const acc = createAccumulator(app, { after });
const files = listFiles(resolve(logsDir)).sort();
let rows = 0;
let failed = 0;
for (const file of files) {
  try {
    const buf = readFileSync(file);
    rows += acc.addLogText((file.endsWith('.gz') ? gunzipSync(buf) : buf).toString('utf8'));
  } catch (err) {
    failed++;
    console.warn(`読み飛ばし: ${relative(resolve(logsDir), file)} (${err.message})`);
  }
}

const { docs, firstDate } = acc.finalizeMonths();

// 出力済みのどの日についても、今回の集計が件数を下回っていないか。
// ログが期限切れで欠けた月は必ず下回る日が出るので、上書きせずに据え置ける
function coversExisting(existing, fresh) {
  const now = new Map(fresh.all.daily.map((r) => [r.date, r.requests]));
  return existing.all.daily.every((r) => (now.get(r.date) ?? -1) >= r.requests);
}
mkdirSync(outDir, { recursive: true });

const written = [];
const frozen = [];
for (const [month, doc] of Object.entries(docs)) {
  const path = join(outDir, `${month}.json`);
  // この月のうち新しく集計する部分の開始日 (移行済みの期間に掛かる月は、その翌日から)
  const cutover = after && after >= `${month}-01`;
  const start = cutover ? shiftDate(after, 1) : `${month}-01`;
  // 最初の日は途中からのログかもしれないので、開始日より「前」から揃っている月だけを完全とみなす
  const complete = firstDate < start;
  if (!existsSync(path)) {
    writeFileSync(path, JSON.stringify(doc));
    written.push(month);
    continue;
  }
  const existing = JSON.parse(readFileSync(path, 'utf8'));
  if (complete) {
    const out = cutover ? mergeCutoverMonth(existing, doc, after, app.metrics.map((m) => m.id)) : doc;
    writeFileSync(path, JSON.stringify(out));
    written.push(month);
  } else if (!cutover && coversExisting(existing, doc)) {
    // 月の途中から計測を始めた最初の月など。ログは月初からは無いが、出力済みの日はすべて数え直せている
    writeFileSync(path, JSON.stringify(doc));
    written.push(month);
  } else {
    frozen.push(month);
  }
}

// index.json はディスク上の全月から作り直す (確定済みの月はファイルが正)
const all = readdirSync(outDir).filter((f) => /^\d{4}-\d{2}\.json$/.test(f)).sort()
  .map((f) => JSON.parse(readFileSync(join(outDir, f), 'utf8')));
const days = all.flatMap((d) => d.all.daily.map((r) => r.date));
const index = buildIndex(app, all, { min: days[0] || null, max: days[days.length - 1] || null, baseline });
writeFileSync(indexPath, JSON.stringify(index));

const sum = (fn) => index.real_user.monthly.reduce((a, m) => a + fn(m), 0);
console.log(`${app.name} (${appId})`);
console.log(`  読んだログ: ${files.length - failed}件 / ${rows.toLocaleString()}行${failed ? ` (失敗 ${failed}件)` : ''}`);
console.log(`  書き出した月: ${written.join(', ') || 'なし'}${frozen.length ? ` / 確定済みで据え置き: ${frozen.join(', ')}` : ''}`);
console.log(`  保存期間: ${index.range.min || '-'} 〜 ${index.range.max || '-'} (${index.months.length}か月)`);
console.log(`  ボット除外後の累計: リクエスト ${sum((m) => m.requests).toLocaleString()} / ${app.metrics.map((m) => `${m.short} ${sum((r) => r.metrics[m.id] || 0).toLocaleString()}`).join(' / ')}`);
console.log(`  出力: ${relative(root, outDir)}/`);
