// Webrium - アプリの追加方法 (画面内ガイド)

import { h, card } from '../ui/dom.js';

const TEMPLATE = `{
  "id": "my-app",
  "name": "新しいアプリ",
  "description": "ひとこと説明",
  "url": "https://my-app.example.com/",
  "data": { "url": "data/my-app/index.json" },
  "internalDomains": ["my-app.example.com"],
  "metrics": [
    { "id": "pvs", "label": "ページビュー (PV)", "short": "PV", "role": "pv",
      "match": { "paths": ["/", "/index.html"] } },
    { "id": "plays", "label": "プレイ回数", "short": "プレイ",
      "match": { "pathPrefix": "/track/play", "status": "200" } }
  ]
}`;

export function renderAdd(ctx) {
  const copy = h('button', { type: 'button', class: 'btn', onclick: async () => {
    try { await navigator.clipboard.writeText(TEMPLATE); copy.textContent = 'コピーしました'; } catch { copy.textContent = 'コピーできませんでした'; }
  } }, 'テンプレートをコピー');

  return h('div', { class: 'page narrow' },
    h('header', { class: 'page-head' }, h('div', { class: 'page-titles' },
      h('h1', null, 'アプリを追加'),
      h('p', { class: 'page-sub' }, `コードの変更は不要です。apps.json に 1 エントリ足すだけで、アプリ別画面と横断ビューの両方に並びます (現在 ${ctx.apps.length}件)。`))),
    card({ title: '1. apps.json にエントリを追加', subtitle: 'metrics の定義がそのまま KPI・推移グラフ・CSV の列になります', actions: copy },
      h('pre', { class: 'code' }, TEMPLATE),
      h('ul', { class: 'notes' },
        h('li', null, h('code', null, 'match'), ' は ', h('code', null, 'paths'), ' (完全一致) / ', h('code', null, 'pathPrefix'), ' / ', h('code', null, 'pathSuffix'), ' / ', h('code', null, 'status'), ' / ', h('code', null, 'query'), ' を組み合わせて書けます。'),
        h('li', null, h('code', null, 'role: "pv"'), ' を付けた指標が、横断ビューで他アプリと比べる共通の PV になります。'),
        h('li', null, 'クエリ文字列の値ごとの内訳 (ゲーム結果・言語など) は ', h('code', null, 'breakdowns'), ' と ', h('code', null, 'sections'), ' で追加できます。書き方は README とマジミラdle の定義を参照してください。'))),
    card({ title: '2. 統計データを生成', subtitle: 'CloudFront 標準ログ (.gz) のフォルダを渡します。保存するのは件数だけで、IP などの識別情報は書き出しません' },
      h('pre', { class: 'code' }, 'aws s3 sync s3://<ログ用バケット>/<prefix> logs/my-app\nnode scripts/aggregate.mjs my-app logs/my-app'),
      h('p', { class: 'card-sub' }, 'data/my-app/ に index.json (月次) と月別ファイルが出力されます。確定した月は書き換えないので、ログが期限切れになっても統計は残ります。')),
    card({ title: '3. その場で試す', subtitle: '要約データが無くても確認できます' },
      h('p', null, 'サイドバーからアプリを開き、ログファイルを画面にドロップするか「S3連携設定」から直接同期すると、ブラウザ内で集計して表示します。'))
  );
}
