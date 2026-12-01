'use strict';

// 対戦申し込みの保存（utils/challenge.js が使う）
//
// ・申し込みメッセージのIDをキーに「どのゲーム・誰から誰へ・対局の設定」を保存する。
//   承諾/辞退のボタンは index.js の常駐ハンドラが受けてこの記録を引くため、
//   Bot を再起動しても申し込みは生き残り、5分を過ぎても応答できる。
// ・保存先は data ブランチの pending-challenges.json（utils/sessions.js と同じ仕組み）。
//   index.js の gameStores に登録してある。

const path = require('node:path');
const { createJsonStore } = require('./json-store');

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const st = createJsonStore({
  file: 'pending-challenges.json',
  label: 'pending-challenges',
  localFile:
    process.env.PENDING_CHALLENGES_LOCAL_PATH ||
    path.join(__dirname, '..', 'data', 'pending-challenges.json'),
  empty: () => ({ version: 1, challenges: {} }),
  sanitize(raw) {
    if (!isPlainObject(raw) || !isPlainObject(raw.challenges)) {
      throw new Error('pending-challenges.json の形式が正しくありません');
    }
    const out = { version: 1, challenges: {} };
    for (const [messageId, rec] of Object.entries(raw.challenges)) {
      if (!isPlainObject(rec)) continue;
      out.challenges[messageId] = rec;
    }
    return out;
  },
  count: (d) => Object.keys(d.challenges).length,
});

/** 申し込みを保存する（同じメッセージIDなら上書き） */
function put(messageId, record) {
  st.data.challenges[messageId] = { ...structuredClone(record) };
  st.markDirty();
}

/** 申し込みを引く。なければ null */
function get(messageId) {
  const rec = st.data.challenges[messageId];
  return rec ? structuredClone(rec) : null;
}

/** 申し込みを消す。消したものがあれば true */
function remove(messageId) {
  if (!(messageId in st.data.challenges)) return false;
  delete st.data.challenges[messageId];
  st.markDirty();
  return true;
}

/** 保存済みの申し込みすべて [{ messageId, ...記録 }] */
function list() {
  return Object.entries(st.data.challenges).map(([messageId, rec]) => ({
    messageId,
    ...structuredClone(rec),
  }));
}

module.exports = {
  put, get, remove, list,
  store: st,
  setSaveHandler: st.setSaveHandler,
  importRecords: st.importRecords,
  flush: st.flush,
};
