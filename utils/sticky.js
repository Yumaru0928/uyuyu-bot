'use strict';

// スティッキーメッセージ（指定したメッセージをチャンネルの最下部に常駐させる機能）
// の設定ストアと、再投稿まわりの判定ロジック。
//
// ・設定はチャンネル単位: channels[channelId] = { guildId, content, lastMessageId, updatedBy, updatedAt }
// ・保存は utils/json-store.js 経由（data ブランチの sticky-messages.json に永続化される）
// ・実際の再投稿は events/sticky-message.js が担当し、ここの純粋関数で「送るべきか」を判定する

const path = require('node:path');
const { createJsonStore } = require('./json-store');

// 再投稿の最小間隔。これより短い間隔では送り直さない（連投チャンネルでの暴走・レート制限対策）
const COOLDOWN_MS = 5 * 1000;
// スティッキー本文の最大長（Discord のメッセージ上限）
const MAX_CONTENT_LENGTH = 2000;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const st = createJsonStore({
  file: 'sticky-messages.json',
  label: 'sticky',
  localFile: process.env.STICKY_LOCAL_PATH || path.join(__dirname, '..', 'data', 'sticky-messages.json'),
  empty: () => ({ version: 1, channels: {} }),
  sanitize(raw) {
    if (!isPlainObject(raw) || !isPlainObject(raw.channels)) {
      throw new Error('sticky-messages.json の形式が正しくありません');
    }
    const out = { version: 1, channels: {} };
    for (const [channelId, entry] of Object.entries(raw.channels)) {
      if (!isPlainObject(entry)) continue;
      if (typeof entry.content !== 'string' || entry.content.length === 0) continue;
      out.channels[channelId] = {
        guildId: typeof entry.guildId === 'string' ? entry.guildId : null,
        content: entry.content.slice(0, MAX_CONTENT_LENGTH),
        lastMessageId: typeof entry.lastMessageId === 'string' ? entry.lastMessageId : null,
        updatedBy: typeof entry.updatedBy === 'string' ? entry.updatedBy : null,
        updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : 0,
      };
    }
    return out;
  },
  count: (d) => Object.keys(d.channels).length,
});

/** チャンネルのスティッキー設定を返す（無ければ null） */
function getSticky(channelId) {
  const entry = st.data.channels[channelId];
  return entry ? { ...entry } : null;
}

/** スティッキーを設定する。本文は呼び出し側で検証済みの前提 */
function setSticky(channelId, { guildId, content, lastMessageId = null, updatedBy = null }) {
  st.data.channels[channelId] = {
    guildId: guildId ?? null,
    content: String(content).slice(0, MAX_CONTENT_LENGTH),
    lastMessageId,
    updatedBy,
    updatedAt: Date.now(),
  };
  st.markDirty();
  return getSticky(channelId);
}

/** 再投稿で送られたメッセージIDを記録する */
function setLastMessageId(channelId, messageId) {
  const entry = st.data.channels[channelId];
  if (!entry) return;
  entry.lastMessageId = messageId;
  st.markDirty();
}

/** スティッキーを解除する。元々あったかどうかを返す */
function removeSticky(channelId) {
  if (!st.data.channels[channelId]) return false;
  delete st.data.channels[channelId];
  st.markDirty();
  return true;
}

/**
 * 受信したメッセージに対してスティッキー処理をすべきかの判定（純粋関数）。
 * - Bot 自身のメッセージでは何もしない（再投稿した自分で無限ループしないため）
 * - 他の Bot / Webhook のメッセージでも何もしない（ミラー投稿などで無駄に反応しないため）
 * - 現在のスティッキーそのもの（最後に再投稿したメッセージ）では何もしない
 */
function shouldHandleMessage({ authorId, authorIsBot, isWebhook, messageId, sticky }) {
  if (!sticky) return false;
  if (authorIsBot || isWebhook) return false;
  if (messageId && sticky.lastMessageId && messageId === sticky.lastMessageId) return false;
  return true;
}

/**
 * あと何ミリ秒待てば再投稿できるか（0 なら今すぐ送ってよい）。
 * lastPostedAt はこのプロセスで最後に再投稿した時刻（未投稿なら 0）。
 */
function repostWaitMs(now, lastPostedAt) {
  if (!lastPostedAt) return 0;
  return Math.max(0, COOLDOWN_MS - (now - lastPostedAt));
}

/**
 * チャンネルにスティッキーを投稿し直す（前回の投稿があれば消してから送る）。
 * 送信できたメッセージを返す。設定が消えていた・送信できなければ null。
 */
async function sendSticky(channel) {
  const entry = getSticky(channel.id);
  if (!entry) return null;
  if (entry.lastMessageId) {
    try {
      const old = await channel.messages.fetch(entry.lastMessageId);
      await old.delete();
    } catch { /* 既に消えている・権限が無い場合はそのまま続行 */ }
  }
  const sent = await channel.send({ content: entry.content });
  setLastMessageId(channel.id, sent.id);
  return sent;
}

module.exports = {
  COOLDOWN_MS,
  MAX_CONTENT_LENGTH,
  getSticky,
  setSticky,
  setLastMessageId,
  removeSticky,
  shouldHandleMessage,
  repostWaitMs,
  sendSticky,
  store: st,
  setSaveHandler: st.setSaveHandler,
  importRecords: st.importRecords,
  flush: st.flush,
};
