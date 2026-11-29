#!/usr/bin/env bash
# Webrium の中身 (画面のファイルと統計データ) を、公開サイト (AWS) の S3 に上げる。日々の更新用で、GitHub Actions から使う。
# 認証の仕組み (スタック・Lambda・/auth/ の部品) には触らない。そちらは scripts/deploy-aws.sh (ttic_auth) で手で更新する。
#   必要: AWS CLI v2 と認証情報
#   使い方:
#     S3_BUCKET=... CF_DISTRIBUTION_ID=... scripts/upload-aws.sh   # 画面と統計データ
#     DATA_ONLY=1 S3_BUCKET=... scripts/upload-aws.sh              # 統計データだけ (毎時の更新)
# 上げる範囲は auth.config.json (site / private / privateExclude) と揃えておくこと。
set -euo pipefail
cd "$(dirname "$0")/.."
BUCKET="${S3_BUCKET:?S3_BUCKET を指定してください}"
export AWS_DEFAULT_REGION="us-east-1"

if [ -z "${DATA_ONLY:-}" ]; then
  DIST="${CF_DISTRIBUTION_ID:?CF_DISTRIBUTION_ID を指定してください}"
  echo "== 画面のファイル (s3://$BUCKET/site/)"
  # 毎回更新を確かめさせる (no-cache) ので、反映の遅れは出ない
  aws s3 cp index.html "s3://$BUCKET/site/index.html" --cache-control "no-cache" --only-show-errors
  for dir in css js; do
    aws s3 sync "$dir" "s3://$BUCKET/site/$dir" --delete --exclude ".*" --exclude "*/.*" --cache-control "no-cache" --only-show-errors
  done
fi

# ログイン後にだけ読める場所 (private/)。画面からは /private/... で読む
echo "== 統計データ (s3://$BUCKET/private/)"
aws s3 cp apps.json "s3://$BUCKET/private/apps.json" --only-show-errors
# デモ用の架空データ (data/demo-*) は上げない
aws s3 sync data "s3://$BUCKET/private/data" --delete --exclude ".*" --exclude "*/.*" --exclude "demo-*" --only-show-errors

if [ -z "${DATA_ONLY:-}" ]; then
  echo "== CloudFront のキャッシュ無効化"
  aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/*" --query "Invalidation.Id" --output text
fi
