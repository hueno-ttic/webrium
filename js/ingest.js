// Webrium - ブラウザ内でのログ取込 (ファイル読込 / ドラッグ&ドロップ / S3 直接同期)
// 取り込んだ結果は表示中のアプリのデータを一時的に置き換える (ページを再読込すると要約 JSON に戻る)。

import { createAccumulator } from './core/aggregate.js';
import { h } from './ui/dom.js';

const AWS_SDK_URL = 'https://sdk.amazonaws.com/js/aws-sdk-2.1600.0.min.js';
const S3_MAX_FILES = 300; // ブラウザのメモリ保護のため、新しい順にここまで
const awsKey = (app) => `webrium_aws_${app.id}`;

let overlay;

function loading(title, sub = '', pct = 0) {
  if (!overlay) {
    overlay = h('div', { class: 'overlay', role: 'status', 'aria-live': 'polite' },
      h('div', { class: 'overlay-card' }, h('div', { class: 'spinner' }), h('h3'), h('p'), h('div', { class: 'progress' }, h('span'))));
    document.body.append(overlay);
  }
  overlay.querySelector('h3').textContent = title;
  overlay.querySelector('p').textContent = sub;
  overlay.querySelector('.progress span').style.width = `${pct}%`;
  overlay.hidden = false;
}

const done = () => { if (overlay) overlay.hidden = true; };

async function gunzip(buffer) {
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

async function bufferToText(name, buffer) {
  return name.endsWith('.gz') ? gunzip(buffer) : new TextDecoder('utf-8').decode(buffer);
}

function loadScriptOnce(src) {
  loadScriptOnce.cache ||= {};
  return (loadScriptOnce.cache[src] ||= new Promise((resolve, reject) => {
    const s = h('script', { src });
    s.onload = resolve;
    s.onerror = () => { delete loadScriptOnce.cache[src]; reject(new Error(`${src} を読み込めませんでした`)); };
    document.head.append(s);
  }));
}

export function createIngest({ onDataset, currentApp }) {
  const fileInput = h('input', { type: 'file', multiple: true, accept: '.gz,.log,.txt', hidden: true });
  document.body.append(fileInput);
  let pickTarget = null;

  async function processFiles(app, fileList) {
    const files = [...fileList];
    const acc = createAccumulator(app);
    let ok = 0;
    let rows = 0;
    loading('ログファイルを解析中', 'ファイルを解凍してデータを抽出しています…', 0);
    for (let i = 0; i < files.length; i++) {
      loading(`ログファイルを解析中 (${i + 1}/${files.length})`, files[i].name, Math.round((i / files.length) * 100));
      try {
        rows += acc.addLogText(await bufferToText(files[i].name, await files[i].arrayBuffer()));
        ok++;
      } catch (err) {
        console.error(`解析に失敗: ${files[i].name}`, err);
      }
    }
    done();
    if (!ok || !rows) {
      alert('ログファイルの読み込みに失敗しました。CloudFront の標準アクセスログ形式か確認してください。');
      return;
    }
    onDataset(app, acc.finalize(), `ファイル読込 (${ok}ファイル)`);
  }

  fileInput.addEventListener('change', () => {
    if (pickTarget && fileInput.files.length) processFiles(pickTarget, fileInput.files);
    fileInput.value = '';
  });

  // --- ドラッグ&ドロップ (アプリ画面を開いているときだけ受け付ける) ---
  const drop = h('div', { class: 'overlay drop', hidden: true },
    h('div', { class: 'overlay-card' }, h('h3', null, 'ここに CloudFront ログファイルをドロップ'), h('p')));
  document.body.append(drop);
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const app = currentApp();
    drop.querySelector('p').textContent = app
      ? `「${app.name}」のログとして解析します (.gz / .log を複数まとめて可)`
      : 'アプリを選んでからドロップしてください (横断ビューでは取り込めません)';
    drop.hidden = false;
  });
  drop.addEventListener('dragover', (e) => e.preventDefault());
  drop.addEventListener('dragleave', (e) => { if (e.target === drop) drop.hidden = true; });
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.hidden = true;
    const app = currentApp();
    if (app && e.dataTransfer.files.length) processFiles(app, e.dataTransfer.files);
  });

  // --- S3 直接同期 ---
  async function syncFromS3(app, config) {
    loading('AWS S3同期中', 'S3バケットのオブジェクト一覧を取得しています…', 5);
    try {
      await loadScriptOnce(AWS_SDK_URL);
      /* global AWS */
      const s3 = new AWS.S3({ accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, region: config.region });
      let objects = [];
      let token;
      do {
        const page = await s3.listObjectsV2({ Bucket: config.bucket, Prefix: config.prefix || undefined, ContinuationToken: token }).promise();
        objects = objects.concat((page.Contents || []).filter((o) => o.Key.endsWith('.gz')));
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);

      if (!objects.length) {
        done();
        alert('指定されたバケット/プレフィックスに .gz ログファイルが見つかりません。');
        return;
      }
      objects.sort((a, b) => b.LastModified - a.LastModified);
      const targets = objects.slice(0, S3_MAX_FILES);

      const acc = createAccumulator(app);
      for (let i = 0; i < targets.length; i++) {
        loading(`S3ログ取得中 (${i + 1}/${targets.length})`, targets[i].Key.split('/').pop(), Math.round(((i + 1) / targets.length) * 100));
        const obj = await s3.getObject({ Bucket: config.bucket, Key: targets[i].Key }).promise();
        acc.addLogText(await gunzip(obj.Body));
      }
      done();
      const suffix = objects.length > targets.length ? ` / 全${objects.length}件中の最新分` : '';
      onDataset(app, acc.finalize(), `S3同期 (${targets.length}ファイル${suffix})`);
    } catch (err) {
      console.error('S3 sync error:', err);
      done();
      alert(`S3との同期中にエラーが発生しました。\n${err.message}\n\n※バケットのCORS設定と、キーが正しいかを確認してください。`);
    }
  }

  function openS3(app) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(awsKey(app))) || {}; } catch { /* 保存なし */ }
    const field = (id, label, attrs = {}) =>
      h('label', { class: 'field' }, h('span', null, label), h('input', { class: 'input', name: id, value: saved[id] || attrs.value || '', ...attrs, value: saved[id] || attrs.value || '' }));

    const form = h('form', { class: 'modal-form' },
      field('accessKeyId', 'AWS Access Key ID', { autocomplete: 'off', placeholder: 'AKIA…' }),
      field('secretAccessKey', 'AWS Secret Access Key', { type: 'password', autocomplete: 'off' }),
      h('div', { class: 'field-row' },
        field('region', 'リージョン (S3)', { value: 'ap-northeast-1' }),
        field('bucket', 'ログ用S3バケット名', { placeholder: app.logs?.bucket || 'my-app-logs-…', value: app.logs?.bucket || '' })),
      field('prefix', 'プレフィックス (任意)', { placeholder: 'cloudfront/', value: app.logs?.prefix || '' }),
      h('div', { class: 'btn-row end' },
        h('button', { type: 'button', class: 'btn', onclick: () => { localStorage.removeItem(awsKey(app)); dialog.close(); alert('このアプリのAWS連携設定を削除しました。'); } }, '設定を削除'),
        h('button', { type: 'submit', class: 'btn btn-primary' }, '保存して同期する'))
    );

    const dialog = h('dialog', { class: 'modal' },
      h('header', { class: 'modal-head' }, h('h2', null, `AWS S3 連携設定 — ${app.name}`),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': '閉じる', onclick: () => dialog.close() }, '×')),
      h('p', { class: 'card-sub' }, 'ブラウザから直接 S3 API を呼び、最新のログファイルを取得して集計します。入力した認証情報は暗号化されず、このブラウザの localStorage にのみ保存されます。読み取り専用の権限に絞ったキーを使ってください。'),
      h('p', { class: 'banner' }, '対象のS3バケットで、このサイトのオリジンからの CORS (GET) が許可されている必要があります。'),
      form
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const config = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v).trim()]));
      config.region ||= 'ap-northeast-1';
      if (!config.accessKeyId || !config.secretAccessKey || !config.bucket) {
        alert('AWS Access Key ID、Secret Access Key、バケット名は必須です。');
        return;
      }
      localStorage.setItem(awsKey(app), JSON.stringify(config));
      dialog.close();
      syncFromS3(app, config);
    });
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }

  return {
    pickFiles(app) { pickTarget = app; fileInput.click(); },
    openS3
  };
}
