# Webrium — アクセス解析ポータル

自作 Web アプリのアクセス状況を、**アプリ別**と**横断**の両方で見るためのサイトです。
**パスキーでログイン**して使います。ログインするまで、アプリ一覧も統計データもサーバーは返しません。

画面はビルド不要 (HTML + ES Modules + Chart.js)。ログインとデータの配信は、別リポジトリの [ttic_auth](https://github.com/hueno-ttic/ttic_auth) (パスキー認証つきでサイトを公開する共通の仕組み) に任せています。このリポジトリにあるのは、その設定 ([auth.config.json](auth.config.json)) と呼び出しだけです。

```sh
# 初回だけ: ttic_auth を隣に置く (場所を変えるなら環境変数 TTIC_AUTH_DIR)
git clone git@github.com:hueno-ttic/ttic_auth.git ../ttic_auth
(cd ../ttic_auth/backend && npm ci)

node scripts/dev-server.mjs
# → http://localhost:8377  (最初のパスキー登録に使うセットアップコードは、起動時に表示される手元用の値)
```

公開先は https://webrium.tt-ic.com/ (AWS)。手順は「[AWS での公開](#aws-での公開)」にあります。

## 画面

| 画面 | URL | 内容 |
|------|-----|------|
| 横断ビュー | `#/` | 合計 KPI、アプリカード (PV と傾向線)、アプリ別の推移比較 (PV / UU / リクエスト / 転送量、折れ線 or 積み上げ)、シェア、時間帯別、比較表 (並べ替え可)、デバイス構成、流入元の合算 |
| アプリ別 | `#/app/<id>` | KPI (前期間比つき)、アクセス推移 (日次 / 時間単位)、配信状況の推移、時間帯別、地域、ステータス、デバイス、OS / ブラウザ、アプリ固有チャート、パス / 参照元ランキング、日次データ表、CSV 出力 |
| アプリを追加 | `#/add` | 追加手順とテンプレート |
| パスキー | `#/passkeys` | 登録済みパスキーの一覧・追加・削除 |

表示期間 (全期間 / 7日 / 30日 / 90日 / 1年 / カスタム、既定は 30日) と「ボット/スキャンを除外」は全画面共通です。
開いたときに読むのは月次の一覧と直近 2〜3 か月分だけで、過去の月は表示期間に入ったときに初めて読みます。

## ログイン (パスキー)

利用者は持ち主 1 人の想定です。パスワードは無く、端末のパスキー (指紋・顔・端末のロック解除) だけで入ります。

- **最初の 1 個**: デプロイ時に 1 回だけ表示される「セットアップコード」を入れて登録します。1 個でも登録されると、このコードは使えなくなります。
- **2 個目以降**: ログインした状態で「パスキー」画面から追加します。端末をなくしたときに備えて 2 個以上の登録をおすすめします (iCloud キーチェーンなどで同期していれば、1 個で複数の端末から使えます)。
- **全部なくしたとき**: AWS コンソールで DynamoDB のテーブル (スタックの出力 `TableName`) から `pk = cred` の項目を消し、`NEW_SETUP_CODE=1 scripts/deploy-aws.sh` でセットアップコードを作り直します。
- ログインは 30 日間有効です。「ログアウト」で、その端末のログインを取り消します。

しくみ:

- パスキーの RP ID は `webrium.tt-ic.com`、使えるのは `https://webrium.tt-ic.com` で開いた画面からだけです。Webrium 専用のサブドメインに閉じているので、`tt-ic.com` やほかのサブドメインのサイトには影響しません (そちらからこのパスキーを使うことも、ログイン中の Cookie が送られることもありません)。
- サーバーが持つのはパスキーの**公開鍵**と、ログイン中を表すランダムな値の**ハッシュ**だけです。秘密鍵は端末から出ません。セットアップコードもハッシュしか保存しません。
- ログイン中の印は、JavaScript から読めない Cookie (`HttpOnly` / `Secure` / `SameSite=Strict`) で持ちます。
- 守っているのは `/private/` 以下 (`apps.json` と `data/` の中身) です。画面の HTML / CSS / JS は誰でも取得できます (中身はこのリポジトリと同じ)。
- 注意: **このリポジトリが公開のあいだは、`data/` の統計は GitHub 上でも読めます**。統計そのものを非公開にするには、リポジトリを非公開にし、GitHub Pages を止めてください。

検証の処理とそのテストは ttic_auth にあります (`backend/app.mjs`。ソフトウェアで作った疑似パスキーで、登録からログインまでを通します)。

## AWS での公開

公開先: https://webrium.tt-ic.com/

```
ブラウザ ── CloudFront ─┬─ /            → S3 site/     画面のファイル
                        └─ /api/*  /private/*
                                        → Lambda ─┬─ DynamoDB  パスキー・セッション
                                                  └─ S3 private/  アプリ一覧と統計データ (ログイン済みのときだけ返す)
```

構成 (CloudFormation テンプレート) と手順 (デプロイスクリプト) は ttic_auth にあります。[scripts/deploy-aws.sh](scripts/deploy-aws.sh) はそれを呼ぶだけで、何を公開するかは [auth.config.json](auth.config.json) に書いてあります。

| auth.config.json | 内容 |
|---|---|
| `appName` / `stackName` / `domainName` | パスキーの確認画面に出る名前 / スタック名 / 公開するドメイン |
| `site` | 誰でも取得できる画面のファイル |
| `private` / `privateExclude` | ログイン後にだけ読めるファイル (画面からは `/private/...` で読む) と、そこから外すもの |
| `csp` | 画面に掛ける Content-Security-Policy (外部の読み込み先を増やすときはここに足す) |
| `dev` | 手元のサーバーだけの設定 (デモ用の `apps.demo.json` も読めるようにしている) |

```sh
# AWS CLI v2 と認証情報がある環境で (AWS CloudShell ならそのまま使える)。ttic_auth を隣に clone しておく
scripts/deploy-aws.sh
```

スクリプトは「テスト → CloudFormation スタックの作成/更新 → Lambda のコードをアップロード → 画面とデータを S3 へ → CloudFront のキャッシュ無効化」を行います。

初回の流れ:

1. 実行中に、証明書の検証用 CNAME が表示されます。`tt-ic.com` を管理している Cloudflare に追加すると (プロキシ OFF / DNS only)、数分で先へ進みます。証明書の自動更新に使うので消さないでください。
2. 完了時に表示される `xxxx.cloudfront.net` へ向けて、Cloudflare に `webrium` (= `webrium.tt-ic.com`) の CNAME を追加します (プロキシ OFF / DNS only)。`tt-ic.com` そのもののレコードには触りません。
3. 最後に表示される**セットアップコード**を控え、https://webrium.tt-ic.com/ を開いて最初のパスキーを登録します。コードの表示はこの 1 回だけです。

RP ID (`webrium.tt-ic.com`) は、あとから変えると登録済みのパスキーがすべて使えなくなります。

### 別のツールにも同じ認証をかける

認証の仕組みは Webrium に依らないので、ほかのツールでも使えます。手順は [ttic_auth の README](https://github.com/hueno-ttic/ttic_auth#readme) にあります。ツールごとにスタックを 1 つ作る形で、パスキー・ログイン・保存先は互いに別々です。

### 日々の更新 (GitHub Actions)

Webrium と認証 (ttic_auth) は別のものとして扱います。自動で更新するのは Webrium の中身だけです。

| 何を | どうやって |
|---|---|
| 画面のファイル・`apps.json` | `main` に push すると、[deploy-aws.yml](.github/workflows/deploy-aws.yml) が S3 に上げる |
| 統計データ (`data/`) | 毎時、[update-data.yml](.github/workflows/update-data.yml) が集計のあとに S3 に上げる |
| 認証の仕組み (スタック・Lambda・`/auth/` の部品)、ドメイン、CSP | 自動では更新しない。変えたときに `scripts/deploy-aws.sh` を手で実行する |

どちらのワークフローも [scripts/upload-aws.sh](scripts/upload-aws.sh) を使い、ttic_auth は必要としません。

初回のデプロイのあと、アップロード用のロールを作ります (`CreateOidcProvider` は、このアカウントに GitHub の OIDC プロバイダーが無いときだけ `true`)。

```sh
aws cloudformation deploy --region us-east-1 --stack-name webrium-deploy-role --template-file ../ttic_auth/infra/aws/github-deploy-role.yaml --capabilities CAPABILITY_IAM --parameter-overrides GitHubRepository=hueno-ttic@11767092/webrium@1475327855 SiteBucketName=<BucketName> DistributionId=<DistributionId>
```

出力の `DeployRoleArn` と、デプロイの最後に表示される値を、リポジトリの Actions 変数に設定します (未設定のあいだ、ワークフローは何もしません)。

| Actions 変数 | 値 |
|---|---|
| `AWS_DEPLOY_ROLE_ARN` | 上のスタックの出力 `DeployRoleArn` |
| `AWS_SITE_BUCKET` / `AWS_DISTRIBUTION_ID` | サイトのスタックの出力 `BucketName` / `DistributionId` |

認証は OIDC で、長期のアクセスキーは使いません。ロールに許可しているのは、対象バケットへのアップロードとキャッシュ無効化だけで、`main` ブランチからの実行に限っています。認証のコード (Lambda) や設定は、このロールでは変えられません。

費用: 固定費のかかるもの (Route 53・WAF・常時起動のサーバー) は使いません。Lambda・DynamoDB・S3・CloudFront はどれも使った分だけで、個人で見る規模なら無料枠に収まる見込みです。証明書 (ACM) は無料です。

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
node scripts/dev-server.mjs
# → http://localhost:8377/?registry=apps.demo.json
```

デモの 2 アプリは乱数で作った架空のアクセスです。本番の `apps.json` には含まれません。
不要なら `apps.demo.json` / `data/demo-*/` / `scripts/make-demo.mjs` を消してください。

## 構成

```
index.html / css/style.css
auth.config.json         公開と認証の設定 (ドメイン、公開するファイル、ログイン後に読めるファイル、CSP)
scripts/dev-server.mjs   手元用サーバー (ttic_auth のものを呼ぶ)
scripts/deploy-aws.sh    AWS への公開 (初回と、認証や構成を変えたとき。ttic_auth のものを呼ぶ)
scripts/upload-aws.sh    画面と統計データだけを S3 に上げる (日々の更新。GitHub Actions が使う)
(認証のサーバー側・ブラウザ側の部品 /auth/auth.js・CloudFormation テンプレートは、別リポジトリ ttic_auth)
apps.json                アプリ定義 (ここに追加する)
data/<id>/               統計データ (index.json + 月別ファイル)
js/core/aggregate.js     ログ集計 (ブラウザ / Node 共通)
js/core/model.js         正規化・期間での再集計
js/views/                overview (横断) / app (アプリ別) / add / login / passkeys
js/ui/                   チャート部品・DOM ヘルパー
js/ingest.js             ブラウザ内のログ取込・S3 同期
scripts/aggregate.mjs    集計 CLI (CloudFront ログ -> 統計)
scripts/import-legacy.mjs 旧形式の要約 JSON の取り込み
```

## 数値の読み方

- 日付・時間帯は JST (`apps.json` の `tzOffsetHours`)。
- UU は IP ベースの推定で、保存しているのは人数だけ。日次表示は日次 UU の合計、月次表示は月間 UU の合計 (どちらも期間をまたぐ重複あり)。横断ビューの合計 UU はアプリ間の重複も除いていません。
- 前期間比は、直前の同じ長さの期間がデータに丸ごと含まれるときだけ表示します。
