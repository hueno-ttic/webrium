// Webrium - ログイン画面 (パスキー)。未ログインのあいだは、これ以外の画面もデータも出さない。

import { h } from '../ui/dom.js';
import * as auth from '/auth/auth.js';

/**
 * @param {{title: string, session: {setupRequired?: boolean}|null, error?: string, onDone: () => void}} opts
 */
export function renderLogin({ title, session, error, onDone }) {
  const message = h('p', { class: 'gate-msg', role: 'alert' }, error || '');
  const say = (text) => { message.textContent = text || ''; };

  // 押してから端末の確認が終わるまで、二重に押せないようにする
  const run = (button, work) => async (e) => {
    e?.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    say('');
    try {
      await work();
      onDone();
    } catch (err) {
      say(err.message);
      button.disabled = false;
    }
  };

  let body;
  if (!session) {
    body = [h('button', { type: 'button', class: 'btn', onclick: () => location.reload() }, 'もう一度試す')];
  } else if (!auth.isSupported()) {
    body = [h('p', { class: 'gate-note' }, 'このブラウザはパスキーに対応していません。新しい Safari / Chrome / Edge / Firefox で開いてください。')];
  } else if (session.setupRequired) {
    const code = h('input', {
      class: 'input', type: 'password', id: 'setup-code', name: 'setup-code', required: true,
      autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false'
    });
    const label = h('input', { class: 'input', type: 'text', id: 'passkey-label', maxlength: 40, placeholder: '例: iPhone', autocomplete: 'off' });
    const submit = h('button', { type: 'submit', class: 'btn btn-primary' }, 'パスキーを登録');
    body = [
      h('p', { class: 'gate-note' }, 'まだパスキーが登録されていません。デプロイ時に表示されたセットアップコードを入れて、この端末のパスキーを登録します。'),
      h('form', { class: 'gate-form', onsubmit: run(submit, () => auth.register({ setupCode: code.value, label: label.value })) },
        h('label', { for: 'setup-code' }, 'セットアップコード'), code,
        h('label', { for: 'passkey-label' }, 'このパスキーの名前 (任意)'), label,
        submit)
    ];
  } else {
    const button = h('button', { type: 'button', class: 'btn btn-primary' }, 'パスキーでログイン');
    button.addEventListener('click', run(button, () => auth.login()));
    body = [
      h('p', { class: 'gate-note' }, '登録済みのパスキー (指紋・顔・端末のロック解除) でログインします。'),
      button
    ];
  }

  return h('div', { class: 'gate-card' },
    h('div', { class: 'brand' },
      h('span', { class: 'brand-mark', 'aria-hidden': 'true' }, '◆'),
      h('span', null, h('strong', null, title), h('small', null, 'ACCESS ANALYTICS'))),
    h('h1', null, 'ログイン'),
    body,
    message);
}
