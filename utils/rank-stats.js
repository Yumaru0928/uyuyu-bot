'use strict';

// /rank の集計データ（発言数・ボイス滞在時間）の保存
//
// ・保存の仕組みは utils/reminders.js と同じ utils/json-store.js
// ・保存先は data ブランチの rank-stats.json。ローカル実行のときは data/rank-stats.json
// ・起動時は index.js が gameStores の一員として data ブランチから読み戻す
// ・ボイスの入室中セッション（開始時刻）もここに保存するので、Bot 再起動をまたいでも
//   退出時に滞在時間を合算できる

const path = require('node:path');
const { createJsonStore } = require('./json-store');
const core = require('./rank-core.js');

const st = createJsonStore({
  file: 'rank-stats.json',
  label: 'rank-stats',
  localFile: process.env.RANK_LOCAL_PATH || path.join(__dirname, '..', 'data', 'rank-stats.json'),
  empty: core.emptyData,
  sanitize: core.sanitize,
  count: (d) => Object.keys(d.guilds).length,
});

/** 発言数を1増やす */
function recordMessage(guildId, userId) {
  core.addMessage(st.data, guildId, userId);
  st.markDirty();
}

/** ボイス状態の遷移を反映する。変更があったときだけ保存予約する */
function applyVoiceTransition(input) {
  const result = core.applyVoiceTransition(st.data, input);
  if (result.changed) st.markDirty();
  return result;
}

/** /rank 表示用の集計結果（トップ＋実行者自身の順位） */
function ranking(guildId, type, selfId) {
  return core.topWithSelf(st.data, guildId, type, selfId, core.TOP_LIMIT);
}

module.exports = {
  recordMessage,
  applyVoiceTransition,
  ranking,
  store: st,
  setSaveHandler: st.setSaveHandler,
  importRecords: st.importRecords,
  flush: st.flush,
};
