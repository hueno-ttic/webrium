// Webrium - パスキーの管理 (一覧・追加・削除)。ログイン済みの画面からだけ開ける。

import { h, card, fmtDateTime } from '../ui/dom.js';
import * as auth from '/auth/auth.js';

// 一覧は開いたときに取りに行く。null = 未取得
let cache = null;
let notice = '';

export function resetPasskeys() {
  cache = null;
  notice = '';
}

export function renderPasskeys(ctx) {
  const refresh = () => ctx.setUi('passkeys', Date.now());
  const load = () => auth.listPasskeys()
    .then((list) => { cache = { list }; })
    .catch((err) => { cache = { error: err.message }; if (err.status === 401) ctx.requireLogin(); })
    .finally(refresh);
  if (!cache) {
    cache = { loading: true };
    load();
  }

  const act = (work, done) => async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    try {
      await work();
      notice = done;
    } catch (err) {
      notice = err.message;
      if (err.status === 401) return ctx.requireLogin();
    }
    await load();
  };

  const label = h('input', { class: 'input', type: 'text', maxlength: 40, placeholder: '名前 (例: iPhone)', 'aria-label': '追加するパスキーの名前', autocomplete: 'off' });
  const add = h('button', { type: 'button', class: 'btn btn-primary', onclick: act(() => auth.register({ label: label.value }), 'パスキーを追加しました') }, 'この端末のパスキーを追加');

  let body;
  if (cache.loading) body = h('p', { class: 'empty' }, '読み込み中…');
  else if (cache.error) body = h('p', { class: 'empty' }, cache.error);
  else {
    body = h('ul', { class: 'passkey-list' }, cache.list.map((p) => h('li', null,
      h('div', null,
        h('strong', null, p.label),
        p.current ? h('span', { class: 'tag' }, 'いま使用中') : null,
        h('small', null, `登録 ${fmtDateTime(p.createdAt)} ・ 最後の利用 ${fmtDateTime(p.lastUsedAt)}${p.backedUp ? ' ・ 他の端末と同期' : ''}`)),
      h('button', {
        type: 'button', class: 'btn', disabled: cache.list.length <= 1,
        title: cache.list.length <= 1 ? '最後の 1 個は削除できません' : null,
        onclick: act(async () => {
          if (!confirm(`「${p.label}」を削除します。このパスキーではログインできなくなります。`)) throw new Error('');
          await auth.deletePasskey(p.id);
        }, '削除しました')
      }, '削除'))));
  }

  return h('div', { class: 'page narrow' },
    h('header', { class: 'page-head' }, h('div', { class: 'page-titles' },
      h('h1', null, 'パスキー'),
      h('p', { class: 'page-sub' }, 'このサイトに入れるパスキーの一覧です。端末をなくしたときに備えて、2 個以上の登録をおすすめします。'))),
    card({ title: '登録済みのパスキー' },
      body,
      notice ? h('p', { class: 'card-sub', role: 'status' }, notice) : null),
    card({ title: 'パスキーを追加', subtitle: '追加したい端末でこの画面を開いて押します。iCloud キーチェーンや Google パスワードマネージャーで同期していれば、1 個で複数の端末から使えます' },
      h('div', { class: 'btn-row' }, label, add)));
}
