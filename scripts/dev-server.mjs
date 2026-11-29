#!/usr/bin/env node
// 手元で動かすためのサーバー。本体は別リポジトリ ttic_auth にあり、ここはそれを呼ぶだけ
// (ログインと /private/ の扱いを本番と同じにするため)。設定は auth.config.json。
//
//   git clone git@github.com:hueno-ttic/ttic_auth.git ../ttic_auth   # 初回だけ
//   (cd ../ttic_auth/backend && npm ci)                               # 初回だけ
//   node scripts/dev-server.mjs            # → http://localhost:8377
//
// ttic_auth の場所は環境変数 TTIC_AUTH_DIR でも指定できる (既定は、このリポジトリの隣の ../ttic_auth)。

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const server = resolve(root, process.env.TTIC_AUTH_DIR || '../ttic_auth', 'bin/dev-server.mjs');
if (!existsSync(server)) {
  console.error(`ttic_auth が見つかりません (${server})。隣に clone するか、TTIC_AUTH_DIR で場所を指定してください。`);
  process.exit(1);
}
process.chdir(root);
await import(pathToFileURL(server).href);
