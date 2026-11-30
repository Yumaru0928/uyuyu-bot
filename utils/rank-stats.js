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

// 発言 XP のスパム対策（メモリ上のみ。再起動でリセットされてよい）
// ・クールダウン60秒
// ・短すぎる発言（3文字未満）と、直前と同じ内容の連投は対象外
// ・1日あたりの発言 XP 上限
const MESSAGE_XP_COOLDOWN_MS = 60 * 1000;
const lastMessageXpAt = new Map();
const lastCountedContent = new Map();
const dailyMessageXp = new Map();

function jstDateKey(now) {
  return new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * 発言で XP を付与する。スパム対策に引っかかった場合は gained 0 で返す。
 * @returns {{ gained: number, xp: number, level: number, leveledUp: boolean }}
 */
function gainMessageXp(guildId, userId, options = {}) {
  const { now = Date.now(), rng = Math.random, content = null } = options;
  const key = `${guildId}:${userId}`;
  const standing = core.xpStanding(st.data, guildId, userId);
  const noGain = { gained: 0, xp: standing.xp, level: standing.level, leveledUp: false };

  if (typeof content === 'string') {
    const trimmed = content.trim();
    if (trimmed.length < core.MESSAGE_XP_MIN_LENGTH) return noGain;
    if (lastCountedContent.get(key) === trimmed) return noGain;
  }

  const last = lastMessageXpAt.get(key) || 0;
  if (now - last < MESSAGE_XP_COOLDOWN_MS) return noGain;

  const dayKey = `${key}:${jstDateKey(now)}`;
  const gainedToday = dailyMessageXp.get(dayKey) || 0;
  if (gainedToday >= core.MESSAGE_XP_DAILY_CAP) return noGain;

  lastMessageXpAt.set(key, now);
  if (typeof content === 'string') lastCountedContent.set(key, content.trim());
  const amount = core.MESSAGE_XP_MIN + Math.floor(rng() * (core.MESSAGE_XP_MAX - core.MESSAGE_XP_MIN + 1));
  const capped = Math.min(amount, core.MESSAGE_XP_DAILY_CAP - gainedToday);
  dailyMessageXp.set(dayKey, gainedToday + capped);
  const result = core.addXp(st.data, guildId, userId, capped);
  st.markDirty();
  return result;
}

/** チャンネルの現在人数をセッションの最大同時人数へ反映する */
function noteChannelPopulation(guildId, channelId, humans) {
  if (core.noteChannelPopulation(st.data, guildId, channelId, humans)) {
    st.markDirty();
  }
}

/**
 * ボイス状態の遷移を反映する。精算された滞在時間は XP にも換算するが、
 * セッション中に2人以上いたことがない（1人 VC の放置）場合は XP を付けない。
 */
function applyVoiceTransition(input) {
  const peakBefore = core.sessionPeakHumans(st.data, input.guildId, input.userId);
  const result = core.applyVoiceTransition(st.data, input);
  let xpResult = null;
  if (result.settledSeconds > 0) {
    const minutes = Math.floor(result.settledSeconds / 60);
    const peak = peakBefore ?? core.sessionPeakHumans(st.data, input.guildId, input.userId);
    if (minutes > 0 && (peak ?? 1) >= core.VOICE_XP_MIN_PEAK_HUMANS) {
      xpResult = core.addXp(st.data, input.guildId, input.userId, minutes * core.VOICE_XP_PER_MINUTE);
    }
  }
  if (result.changed || xpResult) st.markDirty();
  return { ...result, xp: xpResult };
}

/** /rank 表示用の集計結果（トップ＋実行者自身の順位） */
function ranking(guildId, type, selfId) {
  return core.topWithSelf(st.data, guildId, type, selfId, core.TOP_LIMIT);
}

/** ランクカード表示用の個人ステータス（XP・レベル・順位） */
function userStanding(guildId, userId) {
  return core.xpStanding(st.data, guildId, userId);
}

module.exports = {
  recordMessage,
  gainMessageXp,
  applyVoiceTransition,
  noteChannelPopulation,
  ranking,
  userStanding,
  store: st,
  setSaveHandler: st.setSaveHandler,
  importRecords: st.importRecords,
  flush: st.flush,
};
