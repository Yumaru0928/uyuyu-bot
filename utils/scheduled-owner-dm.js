'use strict';

// サーバー所有者へのDMの一斉送信「予約」（!dmall-at）の保存と発火スケジューラ
//
// ・所有者が事前に予約しておくと、指定日時（JST）に Bot が全導入サーバーの
//   所有者へ同じ文面をDMする。操作できない時間帯に送りたいとき用。
// ・保存は utils/reminders.js と同じ utils/json-store.js（data ブランチへ自動保存、
//   起動時は index.js が gameStores 経由で読み戻す）ので、再起動しても予約は残る。
// ・発火は startScheduler(client) が30秒間隔で期限到来分を拾う。発火済みの予約は
//   ストアから消えるので二重送信にはならない。
// ・結果（成功／失敗の一覧）は予約したチャンネルへ投稿して知らせる。

const path = require('node:path');
const { createJsonStore } = require('./json-store');
const { EmbedBuilder } = require('discord.js');

const CHECK_INTERVAL_MS = 30 * 1000;
const MAX_BODY_LENGTH = 2000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

function emptyData() {
  return { entries: [] };
}

function sanitize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('scheduled-owner-dms.json の形式が正しくありません');
  }
  const out = emptyData();
  if (raw.entries === undefined) return out;
  if (!Array.isArray(raw.entries)) {
    throw new Error('scheduled-owner-dms.json の形式が正しくありません');
  }
  for (const e of raw.entries) {
    if (!e || typeof e !== 'object') continue;
    if (typeof e.id !== 'string' || !e.id) continue;
    if (typeof e.channelId !== 'string' || !e.channelId) continue;
    if (typeof e.body !== 'string' || !e.body) continue;
    if (!Number.isFinite(e.fireAt)) continue;
    if (!Array.isArray(e.guildIds)) continue;
    out.entries.push({
      id: e.id,
      channelId: e.channelId,
      body: e.body,
      fireAt: e.fireAt,
      guildIds: e.guildIds.filter((g) => typeof g === 'string'),
      createdAt: Number.isFinite(e.createdAt) ? e.createdAt : 0,
    });
  }
  return out;
}

const st = createJsonStore({
  file: 'scheduled-owner-dms.json',
  label: 'scheduled-owner-dms',
  localFile: process.env.SCHEDULED_OWNER_DM_LOCAL_PATH
    || path.join(__dirname, '..', 'data', 'scheduled-owner-dms.json'),
  empty: emptyData,
  sanitize,
  count: (d) => d.entries.length,
});

/** 当日（JST）の HH:MM のエポックミリ秒を返す */
function jstTodayEpoch(hour, minute, nowMs) {
  const jst = new Date(nowMs + JST_OFFSET_MS);
  return Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate(), hour, minute, 0, 0)
    - JST_OFFSET_MS;
}

/**
 * 「!dmall-at HH:MM 本文…」または「!dmall-at YYYY-MM-DD HH:MM 本文…」を解析する。
 * 日付を省略すると当日の時刻として扱う（どちらもJST）。
 * @returns {{ ok: true, fireAt: number, body: string } | { ok: false, reason: string } | null}
 *   コマンドでなければ null。
 */
function parseDmallAtCommand(content, nowMs = Date.now()) {
  if (typeof content !== 'string' || !content.startsWith('!dmall-at')) return null;
  const m = content.match(/^!dmall-at\s+(?:(\d{4})-(\d{2})-(\d{2})\s+)?(\d{1,2}):(\d{2})\s+([\s\S]+)$/);
  if (!m) return { ok: false, reason: 'format' };
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const body = m[6].trim();
  if (hour > 23 || minute > 59 || !body) return { ok: false, reason: 'format' };
  if (body.length > MAX_BODY_LENGTH) return { ok: false, reason: 'too-long' };
  let fireAt;
  if (m[1] !== undefined) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    fireAt = Date.UTC(year, month - 1, day, hour, minute, 0, 0) - JST_OFFSET_MS;
    // 存在しない日付（2月30日など）は月またぎでずれるので弾く
    const check = new Date(fireAt + JST_OFFSET_MS);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
      return { ok: false, reason: 'format' };
    }
  } else {
    fireAt = jstTodayEpoch(hour, minute, nowMs);
  }
  if (fireAt <= nowMs) return { ok: false, reason: 'past' };
  return { ok: true, fireAt, body };
}

function createId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 一斉送信を予約する */
function queueBroadcast({ channelId, body, fireAt, guildIds }) {
  const entry = {
    id: createId(),
    channelId,
    body,
    fireAt,
    guildIds: [...guildIds],
    createdAt: Date.now(),
  };
  st.data.entries.push(entry);
  st.markDirty();
  return entry;
}

/** 期限到来分を取り出す（ストアからは消える） */
function takeDueEntries(nowMs = Date.now()) {
  const due = [];
  const rest = [];
  for (const e of st.data.entries) {
    (e.fireAt <= nowMs ? due : rest).push(e);
  }
  if (due.length > 0) {
    st.data.entries = rest;
    st.markDirty();
  }
  return due;
}

/** 予約1件を発火する：対象サーバーの所有者へDMし、結果を予約チャンネルへ報告する */
/**
 * 本文を埋め込み（Embed）にする。先頭の「# 見出し」はタイトルに、
 * 残りは説明文に入れる。見出しが無ければ全体を説明文にする。
 */
function buildBroadcastEmbed(body) {
  const lines = String(body).split('\n');
  let title = null;
  if (/^#\s+/.test(lines[0] || '')) {
    title = lines[0].replace(/^#\s+/, '').trim().slice(0, 256);
    lines.shift();
    while (lines.length && lines[0].trim() === '') lines.shift();
  }
  const embed = new EmbedBuilder()
    .setColor(0x0E7A5C)
    .setDescription(lines.join('\n').trim().slice(0, 4096) || '　')
    .setFooter({ text: 'うゆゆBot' })
    .setTimestamp();
  if (title) embed.setTitle(title);
  return embed;
}

async function fireEntry(client, entry) {
  const results = [];
  const seenOwners = new Set();
  for (const guildId of entry.guildIds) {
    let guild = client.guilds.cache.get(guildId) || null;
    if (!guild) {
      try { guild = await client.guilds.fetch(guildId); } catch { guild = null; }
    }
    if (!guild) {
      results.push({ guildId, name: guildId, ok: false });
      continue;
    }
    if (seenOwners.has(guild.ownerId)) {
      results.push({ guildId, name: guild.name, ok: true, duplicate: true });
      continue;
    }
    seenOwners.add(guild.ownerId);
    try {
      const owner = await client.users.fetch(guild.ownerId);
      await owner.send({ embeds: [buildBroadcastEmbed(entry.body)] });
      results.push({ guildId, name: guild.name, ok: true });
    } catch {
      results.push({ guildId, name: guild.name, ok: false });
    }
  }

  const okCount = results.filter((r) => r.ok && !r.duplicate).length;
  const dupCount = results.filter((r) => r.duplicate).length;
  const lines = results.map((r) => (r.duplicate ? `↷ ${r.name}（同一所有者のため省略）` : `${r.ok ? '✓' : '✗'} ${r.name}`));
  const summary = `📢 予約していた一斉DMを送ったよ（成功 ${okCount}／${results.length - dupCount} 件${dupCount ? `、重複省略 ${dupCount} 件` : ''}）\n${lines.join('\n')}`;
  try {
    const channel = await client.channels.fetch(entry.channelId);
    if (channel) await channel.send(summary.slice(0, MAX_BODY_LENGTH));
  } catch (error) {
    console.error('[dmall-at] 結果の報告に失敗しました:', error);
  }
  return results;
}

let schedulerStarted = false;

/** 発火スケジューラを開始する（ready 後に index.js から1回だけ呼ぶ） */
function startScheduler(client) {
  if (schedulerStarted) return;
  schedulerStarted = true;

  const check = async () => {
    const due = takeDueEntries();
    for (const entry of due) {
      try {
        await fireEntry(client, entry);
      } catch (error) {
        console.error('[dmall-at] 発火処理で予期しないエラー:', error);
      }
    }
  };

  check().catch((error) => console.error('[dmall-at] 起動直後の発火チェックに失敗しました:', error));
  const timer = setInterval(() => {
    check().catch((error) => console.error('[dmall-at] 発火チェックに失敗しました:', error));
  }, CHECK_INTERVAL_MS);
  timer.unref();
  console.log(`[dmall-at] スケジューラを開始しました（予約 ${st.data.entries.length} 件）`);
}

module.exports = {
  parseDmallAtCommand,
  jstTodayEpoch,
  queueBroadcast,
  takeDueEntries,
  fireEntry,
  buildBroadcastEmbed,
  startScheduler,
  store: st,
  setSaveHandler: st.setSaveHandler,
  importRecords: st.importRecords,
  flush: st.flush,
  listEntries: () => [...st.data.entries],
};
