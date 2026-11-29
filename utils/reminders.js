'use strict';

// うゆゆBot のリマインダー（/remind）の保存と発火スケジューラ
//
// ・保存の仕組みは utils/gacha-collection.js と同じ utils/json-store.js
// ・保存先は data ブランチの reminders.json。ローカル実行のときは data/reminders.json
// ・起動時は index.js が gameStores の一員として data ブランチから読み戻す
// ・発火は startScheduler(client) が1分間隔で期限到来分を拾う。再起動で期限を過ぎた分も
//   起動直後のチェックでまとめて発火する（takeDue が過去分も対象にするため）
// ・投稿に失敗したら DM にフォールバックし、それも失敗したら諦める。
//   どちらにせよ発火済みのエントリはストアから消えるので、無限リトライにはならない

const path = require('node:path');
const { createJsonStore } = require('./json-store');
const core = require('./remind-core.js');

const CHECK_INTERVAL_MS = 60 * 1000;

const st = createJsonStore({
  file: 'reminders.json',
  label: 'reminders',
  localFile: process.env.REMIND_LOCAL_PATH || path.join(__dirname, '..', 'data', 'reminders.json'),
  empty: core.emptyData,
  sanitize: core.sanitize,
  count: (d) => d.reminders.length,
});

function createId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * リマインダーを登録する。
 * @returns {{ ok: true, entry: object } | { ok: false, reason: 'limit' }}
 */
function registerReminder({ userId, channelId, guildId = null, content, fireAt }) {
  const entry = {
    id: createId(),
    userId,
    channelId,
    guildId,
    content,
    fireAt,
    createdAt: Date.now(),
  };
  const result = core.addReminder(st.data, entry);
  if (!result.ok) return result;
  st.markDirty();
  return { ok: true, entry };
}

/** そのユーザーの未発火分（発火時刻順） */
function listReminders(userId) {
  return core.listForUser(st.data, userId);
}

/** list の番号で取り消す。取り消したエントリか null を返す */
function cancelReminder(userId, number) {
  const removed = core.cancelByNumber(st.data, userId, number);
  if (removed) st.markDirty();
  return removed;
}

/** 期限到来分をストアから取り除いて返す */
function takeDueReminders(now = Date.now()) {
  const due = core.takeDue(st.data, now);
  if (due.length > 0) st.markDirty();
  return due;
}

// 投稿本文。メンションは設定した本人のものだけを許可し、内容に紛れた @everyone 等は鳴らさない
function buildFireMessage(entry) {
  return {
    content: `<@${entry.userId}> ⏰ リマインダーです: ${entry.content}`,
    allowedMentions: { parse: [], users: [entry.userId], roles: [], repliedUser: false },
  };
}

/** 1件発火する。チャンネル投稿→DM の順に試し、結果をログに残す */
async function fireReminder(client, entry) {
  const payload = buildFireMessage(entry);
  try {
    const channel = await client.channels.fetch(entry.channelId);
    if (!channel || typeof channel.send !== 'function') throw new Error('送信できるチャンネルではありません');
    await channel.send(payload);
    console.log(`[remind] 発火しました (user: ${entry.userId}, channel: ${entry.channelId})`);
    return;
  } catch (error) {
    console.warn(`[remind] チャンネルへの投稿に失敗したため DM に切り替えます (channel: ${entry.channelId}):`, error.message);
  }
  try {
    const user = await client.users.fetch(entry.userId);
    await user.send(payload);
    console.log(`[remind] DM で発火しました (user: ${entry.userId})`);
  } catch (error) {
    console.error(`[remind] DM への送信も失敗したため、このリマインダーは破棄します (user: ${entry.userId}):`, error.message);
  }
}

let schedulerStarted = false;

/** 発火スケジューラを開始する（ready 後に index.js から1回だけ呼ぶ） */
function startScheduler(client) {
  if (schedulerStarted) return;
  schedulerStarted = true;

  const check = async () => {
    const due = takeDueReminders();
    for (const entry of due) {
      try {
        await fireReminder(client, entry);
      } catch (error) {
        console.error('[remind] 発火処理で予期しないエラー:', error);
      }
    }
  };

  check().catch((error) => console.error('[remind] 起動直後の発火チェックに失敗しました:', error));
  const timer = setInterval(() => {
    check().catch((error) => console.error('[remind] 発火チェックに失敗しました:', error));
  }, CHECK_INTERVAL_MS);
  timer.unref();
  console.log(`[remind] スケジューラを開始しました（未発火 ${st.data.reminders.length} 件）`);
}

module.exports = {
  registerReminder,
  listReminders,
  cancelReminder,
  takeDueReminders,
  fireReminder,
  startScheduler,
  store: st,
  setSaveHandler: st.setSaveHandler,
  importRecords: st.importRecords,
  flush: st.flush,
};
