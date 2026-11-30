# Webrium — アクセス解析ポータル

自作 Web アプリのアクセス状況を、**アプリ別**と**横断**の両方で見るための静的サイトです。
ビルド不要 (HTML + ES Modules + Chart.js) なので、GitHub Pages にそのまま置けます。

```sh
python3 -m http.server 8377
# → http://localhost:8377
```

## 画面

| 画面 | URL | 内容 |
|------|-----|------|
| 横断ビュー | `#/` | 合計 KPI、アプリカード (PV と傾向線)、アプリ別の推移比較 (PV / UU / リクエスト / 転送量、折れ線 or 積み上げ)、シェア、時間帯別、比較表 (並べ替え可)、デバイス構成、流入元の合算 |
| アプリ別 | `#/app/<id>` | KPI (前期間比つき)、アクセス推移 (日次 / 時間単位)、配信状況の推移、時間帯別、地域、ステータス、デバイス、OS / ブラウザ、アプリ固有チャート、パス / 参照元ランキング、日次データ表、CSV 出力 |
| アプリを追加 | `#/add` | 追加手順とテンプレート |

表示期間 (全期間 / 7日 / 30日 / 90日 / 1年 / カスタム、既定は 30日) と「ボット/スキャンを除外」は全画面共通です。
開いたときに読むのは月次の一覧と直近 2〜3 か月分だけで、過去の月は表示期間に入ったときに初めて読みます。

## アプリを追加する

コードは触らず、[apps.json](apps.json) に 1 エントリ足します。

```jsonc
{
  "id": "my-app",                       // URL とファイル名に使う
  "name": "新しいアプリ",
  "url": "https://my-app.example.com/",
  "data": { "url": "data/my-app/index.json" },  // 統計データの場所 (別オリジンでも CORS が通れば可)
  "internalDomains": ["my-app.example.com"],   // 参照元を Internal 扱いにするドメイン
  "validPaths": ["/", "/index.html"],          // 任意: これ以外へのアクセスはボット扱い (validPathPrefixes も可)
  "metrics": [
    { "id": "pvs", "label": "ページビュー (PV)", "short": "PV", "role": "pv",
      "match": { "paths": ["/", "/index.html"] } },
    { "id": "plays", "label": "プレイ回数", "short": "プレイ",
      "match": { "pathPrefix": "/track/play", "status": "200" } }
  ]
}
```

- `metrics` がそのまま KPI タイル・推移グラフの系列・CSV の列になります。省略すると「HTML ページの読込数」を PV として数えます。
- `match` は `paths` (完全一致) / `pathPrefix` / `pathSuffix` / `status` / `query` の AND です。
- `role: "pv"` の指標が、横断ビューで他アプリと比べる共通の PV です。
- `"uu"` を書くと、IP を使わずに UU を数えます (ボカロP神経衰弱の方式)。アプリ側が「その端末で今日 / 今月はじめて開いたとき」だけ送る合図の件数を、そのまま日次 / 月間 UU にします。IP を記録しないログでも UU が出せます。
- `"logs": { "fields": [...] }` は、記録項目を絞ったログ (CloudFront 標準ログ v2) の列の並びです。ログに `#Fields:` ヘッダーがあればそちらを優先します。
- UU は「いずれかの指標に該当したリクエスト」の IP で数えます (指標に `"uu": false` を付けると対象外)。
- アプリの色は `apps.json` の並び順で決まり、表示中に変わりません (9 件目以降はグラフ上「その他」に集約)。

### アプリ固有のチャート

クエリ文字列の値ごとの内訳は `breakdowns` で集計し、`sections` で表示します (マジミラdle の定義が実例です)。

```jsonc
"breakdowns": [{
  "id": "result", "metric": "plays",      // plays に該当したリクエストだけを対象にする
  "keys": [{ "key": "win", "label": "勝ち" }, { "key": "lose", "label": "負け" }],
  "cases": [                               // 上から評価し、最初に when が合ったケースで値が決まる
    { "when": { "query": { "won": "true" } }, "value": "win" },
    { "param": "result", "lowercase": true, "allow": ["win", "lose"], "otherwise": "lose", "missing": "lose" }
  ]
}],
"sections": [{
  "title": "ゲーム結果",
  "charts": [
    { "type": "bars",  "breakdown": "result", "title": "結果の分布" },
    { "type": "share", "breakdown": "result", "title": "勝率",
      "groups": [{ "label": "勝ち", "keys": ["win"] }, { "label": "負け", "keys": ["lose"] }] },
    // 内訳ではなく、指標どうしの割合 (base を 100% として items を並べる)
    { "type": "rates", "base": "plays", "title": "プレイ数に対する割合",
      "items": [{ "metric": "shares", "label": "結果を共有" }] }
    // base と items には { "breakdown": "id", "key": "値", "label": "..." } も書ける (内訳の 1 つの値を数として使う)
  ]
}]
```

ほかに、次の種類も書けます (ボカロP神経衰弱の定義が実例です)。`"wide": true` を付けたチャートはセクションの 1 行を占めます。

| type | 描くもの | 主な項目 |
|---|---|---|
| `funnel` | 段ごとに細くなる帯と、前の段からの移行率 | `steps`: `rates` の `items` と同じ書き方 (先頭が 100%) |
| `people` | 先頭の段を 100 人としたピクトグラム | `steps` (同上) |
| `gauges` | クリア率などの円弧メーター。下に分布の小さな山 | `items`: `{ label, breakdown, win: "1", dist: "分布の内訳", slot }` |
| `butterfly` | 同じ区分の 2 つの内訳を、それぞれの割合で左右に | `left` / `right`: `{ breakdown, label, slot }` |
| `radar` | 系列ごとの性格を五角形などで比べる | `series`: `{ label, p, slot }`、`axes`: `{ label, kind, breakdown }` (`{p}` を系列の `p` に置き換え。`kind` は `rate` / `mean` / `inverse-mean` / `total`) |
| `ranges` | 度数分布から 10/25/50/75/90% の位置を帯で | `items`: `{ label, breakdown, slot }`、`unit` (`"秒"` なら分秒で表示) |
| `flow` | 内訳の値を流入元として粒子で流し込む | `breakdown`、`target` (流れ込む先の名前) |

- `ranges` と `radar` の平均は、区分のキーを「その区分の上限」とみなして求めた目安です (`"60"` = 〜60、数字でない `"over"` などは最後の区分の外側)。

- `when.query` の値を `true` にすると「その項目が付いているログだけ」になります。あとから項目を足したとき、古いログが新しい内訳に紛れないようにする指定です。
- `when` には `paths` や `status` も書けます。`metric` を省いた内訳は、指標に当たらないリクエスト (例: 訪問の合図) も数えられます。
- あとから足した内訳は、ログが残っている月だけ数え直されます。確定済みの月には入りません。

## データの更新

- 自動: `.github/workflows/update-data.yml` が約 1 時間おきに集計して `data/` をコミットします。GitHub の schedule は大きく間引かれるので、実行のたびに次回を自分で起動する連鎖にしています (待ち時間は Environment `hourly` の Wait timer)。しくみと止め方はワークフローの先頭のコメントにあります。
- 手動: 画面左下の「今すぐ更新」から GitHub の実行画面を開き、Run workflow を押します (1 分ほどで反映)。リンク先は `apps.json` の `updateUrl` です。消すとリンクも出なくなります。

## データの持ち方

### 保存するもの・しないもの

保存するのは**件数だけの統計**です。個人や端末を識別できる値は、出力にも中間ファイルにも残しません。

| 保存する | 保存しない |
|---|---|
| リクエスト数・各指標の件数・UU の「人数」・転送量・応答速度・キャッシュ率 | IP アドレス、そのハッシュ値 |
| ステータス / デバイス種別 / OS / ブラウザ / 地域 (エッジ所在地) / パス / 参照元ドメインごとの件数 | User-Agent の生文字列、クエリ文字列、Cookie、リクエスト ID |

- UU は集計の実行中にメモリ上で数えるだけで、結果は「日ごと・時間ごと・月ごとの人数」として保存します。集計の状態ファイルはありません。
- そのため**期間をまたいで重複を除いた UU は出せません** (全期間の正確な UU など)。日次表示では日次 UU の合計、月次表示では月間 UU の合計を表示します。
- 生ログ (IP を含む) は S3 のログ用バケットにだけ置き、ライフサイクルで自動削除します。手元に同期したコピーは集計が終われば消して構いません (`logs/` は `.gitignore` 済み)。
- パスにユーザー ID などを含むアプリ (例: `/user/123`) を追加する場合は、パス別の件数にそれが残る点に注意してください。

### 10 年分を持つための構成

```
data/<id>/index.json     月次ロールアップの一覧。10 年で 120 行 (約 250KB / gzip 約 60KB)
data/<id>/YYYY-MM.json   その月の日次・時間別・内訳 (約 250KB / gzip 約 30KB)。確定後は書き換えない
```

- 表示期間が 400 日以内なら月別ファイルを必要な分だけ読み、**日次・時間単位**で表示します。
- 400 日を超える期間 (全期間・複数年) は `index.json` だけで**月次**表示します。10 年分でも読むのは 1 ファイルです。
- 10 年分の合成ログ (約 300 万行) で検証済み: 合計 29MB / 122 ファイル、集計は約 13 秒。

### 集計スクリプト

```sh
aws s3 sync s3://<ログ用バケット>/<prefix> logs/my-app
node scripts/aggregate.mjs my-app logs/my-app
```

- 毎回フォルダ内のログを読み直します。ログが月初より前から揃っている月は再集計して上書きし、月の途中からしか無い月 (ログが期限切れになった過去の月) は既存ファイルに触りません。
- S3 のログ保持期間は **62 日以上**にしてください。月が終わったあと、必ずもう一度その月の全日分で再集計されてから確定します。
- `apps.json` の指標定義を変えても、確定済みの月は古い定義のままです (生ログが残っていないため)。

### IP を記録しないアプリ (ボカロP神経衰弱)

新しく追加するアプリは、生ログの段階から IP を持たない構成にできます。

- CloudFront 標準ログ v2 で、記録する項目から IP・Cookie・リクエスト ID を外す (`vocaloidp_card_match` の `infra/aws/access-logs.yaml`)。
- UU は、アプリが localStorage の日付で判定して送る「今日 / 今月はじめて」の合図 (`track/visit?d=1&m=1`) の件数で数える。誰が来たかは分からないまま人数だけが分かる。localStorage を消した端末やプライベートブラウズは別人として数えられる (多めに出る) 点が IP 方式との違い。
- 集計は `.github/workflows/update-data.yml` が毎時行う。リポジトリの Actions 変数 `VCM_LOGS_ROLE_ARN` / `VCM_LOGS_BUCKET` を設定すると動き始める。

### 旧データからの移行 (マジミラdle)

`magimira_wordle_view` の `logs_summary.json` は `scripts/import-legacy.mjs` で `data/magimira-wordle/` に取り込み済みです。

```sh
node scripts/import-legacy.mjs magimira-wordle   # 取り込み元は apps.json の data.legacyUrl
```

- 日次・時間別の行は月別ファイルへ、全期間の合算でしか無い値 (各種内訳・時間帯分布・重複を除いた UU) は `index.json` の `baseline` へ、そのまま入れます。取り込み後に旧 JSON の合計と照合します。
- 何度実行しても構いません。旧 JSON は古い時間別データを落としていきますが、一度取り込んだ行は消えても残します (旧 JSON が既に落としていた 2026-08-30 以前の時間別データは元から無く、復元できません)。
- 旧ツールの更新が続いている間は、`.github/workflows/update-data.yml` を実行すれば追従できます (約 1 時間おきに自動実行。手動でも実行できます)。
- 移行した期間は内訳を日別に持たないため、その期間に掛かる表示範囲では内訳が「移行期間全体の集計」になります (画面に注記)。

**ログからの集計へ切り替えるとき**は、最後に一度取り込みを実行してから `scripts/aggregate.mjs` を動かし始めます。
集計側は `baseline.through` (移行済みの最終日) より後の日だけを数え、切替月は移行分と合成します。切替後は取り込みスクリプトが実行を拒否するので、二重計上は起きません。
切替日の当日だけは旧データの値で確定するため、その日の取り込み時刻以降の数時間分は数えられません。

### ブラウザで直接読む

アプリ画面で「ログファイル読込」またはドラッグ&ドロップ、もしくは「S3連携設定」から、ブラウザ内で集計して表示します。結果はどこにも保存されず、再読込すると消えます。

## デモ (複数アプリの見え方を確認)

```sh
node scripts/make-demo.mjs          # DEMO_DAYS=3650 で 10 年分も作れます
node scripts/aggregate.mjs demo-quiz sample/logs/demo-quiz --registry apps.demo.json
node scripts/aggregate.mjs demo-gallery sample/logs/demo-gallery --registry apps.demo.json
# → http://localhost:8377/?registry=apps.demo.json
```

デモの 2 アプリは乱数で作った架空のアクセスです。本番の `apps.json` には含まれません。
不要なら `apps.demo.json` / `data/demo-*/` / `scripts/make-demo.mjs` を消してください。

## 構成

```
index.html / css/style.css
apps.json                アプリ定義 (ここに追加する)
data/<id>/               統計データ (index.json + 月別ファイル)
js/core/aggregate.js     ログ集計 (ブラウザ / Node 共通)
js/core/model.js         正規化・期間での再集計
js/views/                overview (横断) / app (アプリ別) / add
js/ui/                   チャート部品・DOM ヘルパー
js/ingest.js             ブラウザ内のログ取込・S3 同期
scripts/aggregate.mjs    集計 CLI (CloudFront ログ -> 統計)
scripts/import-legacy.mjs 旧形式の要約 JSON の取り込み
```

## 数値の読み方

- 日付・時間帯は JST (`apps.json` の `tzOffsetHours`)。
- UU は IP ベースの推定で、保存しているのは人数だけ。日次表示は日次 UU の合計、月次表示は月間 UU の合計 (どちらも期間をまたぐ重複あり)。横断ビューの合計 UU はアプリ間の重複も除いていません。
- 前期間比は、直前の同じ長さの期間がデータに丸ごと含まれるときだけ表示します。
