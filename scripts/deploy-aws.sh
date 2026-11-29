#!/usr/bin/env bash
# Webrium を AWS に公開する (初回と、認証の仕組みや構成を変えたとき。手で実行する)。
# 認証と公開の仕組みは別リポジトリ ttic_auth にあり、ここはそれを呼ぶだけ。
# 画面や統計データだけの日々の更新は scripts/upload-aws.sh (GitHub Actions が実行する)。
# 何を公開するか (ドメイン、画面のファイル、ログイン後に読めるファイル) は auth.config.json に書いてある。
#   ttic_auth の場所: 環境変数 TTIC_AUTH_DIR (既定は、このリポジトリの隣の ../ttic_auth)
#   使い方と環境変数 (NEW_SETUP_CODE など) は ttic_auth の bin/deploy.sh を参照。
set -euo pipefail
cd "$(dirname "$0")/.."
AUTH_DIR="${TTIC_AUTH_DIR:-../ttic_auth}"
if [ ! -x "$AUTH_DIR/bin/deploy.sh" ]; then
  echo "ttic_auth が見つかりません ($AUTH_DIR)。隣に clone するか、TTIC_AUTH_DIR で場所を指定してください:" >&2
  echo "  git clone git@github.com:hueno-ttic/ttic_auth.git ../ttic_auth" >&2
  exit 1
fi
exec "$AUTH_DIR/bin/deploy.sh" "$@"
