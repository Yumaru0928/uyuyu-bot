'use strict';

// /rank の純粋ロジック（集計データの操作・並べ替え・整形）。Discord や保存には触らない。
// 保存データ（rank-stats.json）の形式:
// {
//   "version": 2,
//   "guilds": {
//     "<guildId>": {
//       "messages":      { "<userId>": 123 },   // 発言数
//       "voiceSeconds":  { "<userId>": 4567 },  // ボイス滞在の累計秒数
//       "voiceSessions": { "<userId>": { "channelId": "...", "joinedAt": 1760000000000 } },  // 入室中セッション
//       "xp":            { "<userId>": 789 }    // 経験値（レベル制。v2 で追加）
//     }
//   }
// }
// xp が無いギルド（v1 データ）は、発言数・ボイス時間から初期 XP を種付けする（seedXp）。
// 集計はこの機能の導入時点から。過去分の遡及集計はしない。
// ボイスは「入室でセッション開始、退出で滞在秒数を累計」で数える。セッション開始時刻も
// 保存するので、Bot の再起動をまたいでも退出時に正しく合算できる。

const FORMAT_VERSION = 2;

// ---- レベル制（ProBot 風）の定数 ----
// 発言1回で得られる XP の範囲（クールダウンは rank-stats 側で管理）
const MESSAGE_XP_MIN = 15;
const MESSAGE_XP_MAX = 25;
// ボイス滞在1分あたりの XP（退出時の精算で加算）
const VOICE_XP_PER_MINUTE = 10;
// v1 データからの初期 XP 種付けレート
const SEED_XP_PER_MESSAGE = 20;
const SEED_XP_PER_VOICE_MINUTE = 10;
// 発言 XP の1日上限（スパム荒稼ぎ対策。クールダウンと併用）
const MESSAGE_XP_DAILY_CAP = 1000;
// 発言 XP の対象になる最小文字数（「w」等の短文連投対策）
const MESSAGE_XP_MIN_LENGTH = 3;
// ボイス XP はセッション中に2人以上いた時間帯があった場合だけ付ける（1人 VC の放置稼ぎ対策）
const VOICE_XP_MIN_PEAK_HUMANS = 2;

// 1セッションの加算上限（12時間）。取りこぼしや stale なセッションで異常に長い滞在を加算しないため
const MAX_SESSION_MS = 12 * 60 * 60 * 1000;

const TOP_LIMIT = 10;

function emptyGuild() {
  return { messages: {}, voiceSeconds: {}, voiceSessions: {}, xp: {} };
}

/** 空データ */
function emptyData() {
  return { version: FORMAT_VERSION, guilds: {} };
}

function ensureGuild(data, guildId) {
  let g = data.guilds[guildId];
  if (!g) {
    g = emptyGuild();
    data.guilds[guildId] = g;
  }
  return g;
}

function sanitizeCountMap(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [userId, value] of Object.entries(raw)) {
    if (!userId) continue;
    if (!Number.isFinite(value) || value <= 0) continue;
    out[userId] = Math.floor(value);
  }
  return out;
}

/** 読み込んだ生データを検証して整える。不正なエントリは落とす。全体の形が違えば例外 */
function sanitize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('rank-stats.json の形式が正しくありません');
  }
  const out = emptyData();
  if (raw.guilds === undefined) return out;
  if (!raw.guilds || typeof raw.guilds !== 'object' || Array.isArray(raw.guilds)) {
    throw new Error('rank-stats.json の形式が正しくありません');
  }
  for (const [guildId, g] of Object.entries(raw.guilds)) {
    if (!g || typeof g !== 'object' || Array.isArray(g)) continue;
    const guild = emptyGuild();
    guild.messages = sanitizeCountMap(g.messages);
    guild.voiceSeconds = sanitizeCountMap(g.voiceSeconds);
    if (g.voiceSessions && typeof g.voiceSessions === 'object' && !Array.isArray(g.voiceSessions)) {
      for (const [userId, s] of Object.entries(g.voiceSessions)) {
        if (!s || typeof s !== 'object') continue;
        if (typeof s.channelId !== 'string' || !s.channelId) continue;
        if (!Number.isFinite(s.joinedAt) || s.joinedAt <= 0) continue;
        const session = { channelId: s.channelId, joinedAt: s.joinedAt };
        if (Number.isFinite(s.peakHumans) && s.peakHumans >= 1) {
          session.peakHumans = Math.floor(s.peakHumans);
        }
        guild.voiceSessions[userId] = session;
      }
    }
    if (g.xp && typeof g.xp === 'object' && !Array.isArray(g.xp)) {
      guild.xp = sanitizeCountMap(g.xp);
    } else {
      // v1 データ（xp 無し）は発言数・ボイス時間から初期 XP を種付けする
      guild.xp = seedXpForGuild(guild);
    }
    out.guilds[guildId] = guild;
  }
  return out;
}

/** 発言数を1増やす。新しい発言数を返す */
function addMessage(data, guildId, userId) {
  const g = ensureGuild(data, guildId);
  g.messages[userId] = (g.messages[userId] || 0) + 1;
  return g.messages[userId];
}

/** 入室中セッションを精算して累計に加える。加算した秒数を返す（セッションが無ければ 0） */
function settleVoiceSession(data, guildId, userId, now) {
  const g = data.guilds[guildId];
  const session = g?.voiceSessions[userId];
  if (!session) return 0;
  delete g.voiceSessions[userId];
  const elapsedMs = Math.min(Math.max(now - session.joinedAt, 0), MAX_SESSION_MS);
  const seconds = Math.floor(elapsedMs / 1000);
  if (seconds > 0) {
    g.voiceSeconds[userId] = (g.voiceSeconds[userId] || 0) + seconds;
  }
  return seconds;
}

/**
 * ボイス状態の遷移を集計に反映する。
 * ・数えるチャンネル = 接続中かつ AFK チャンネル以外。AFK の滞在は数えない
 * ・数えるチャンネル同士の移動はセッション継続（開始時刻は引き継ぐ）
 * ・退出 / AFK への移動で精算、入室 / AFK からの移動でセッション開始
 * ・同じチャンネル内の変化（ミュート切り替え等）は from === to なので何もしない
 * @returns {{ changed: boolean, settledSeconds: number }}
 */
function applyVoiceTransition(data, { guildId, userId, fromChannelId, toChannelId, afkChannelId = null, now, humans = null }) {
  const counts = (ch) => typeof ch === 'string' && ch.length > 0 && ch !== afkChannelId;
  if (fromChannelId === toChannelId) return { changed: false, settledSeconds: 0 };

  const session = data.guilds[guildId]?.voiceSessions[userId];
  if (session) {
    if (counts(toChannelId)) {
      if (session.channelId !== toChannelId) {
        session.channelId = toChannelId;
        if (Number.isFinite(humans)) {
          session.peakHumans = Math.max(session.peakHumans || 0, Math.floor(humans));
        }
        return { changed: true, settledSeconds: 0 };
      }
      return { changed: false, settledSeconds: 0 };
    }
    const settledSeconds = settleVoiceSession(data, guildId, userId, now);
    return { changed: true, settledSeconds };
  }

  if (counts(toChannelId)) {
    const created = { channelId: toChannelId, joinedAt: now };
    if (Number.isFinite(humans)) created.peakHumans = Math.max(1, Math.floor(humans));
    ensureGuild(data, guildId).voiceSessions[userId] = created;
    return { changed: true, settledSeconds: 0 };
  }
  return { changed: false, settledSeconds: 0 };
}

/** 入室中セッションの最大同時人数（未記録なら null） */
function sessionPeakHumans(data, guildId, userId) {
  const session = data.guilds[guildId]?.voiceSessions[userId];
  if (!session || !Number.isFinite(session.peakHumans)) return null;
  return session.peakHumans;
}

/**
 * チャンネルの現在人数を、そのチャンネルにいる全セッションの最大同時人数へ反映する。
 * 誰かの入退室のたびに呼ぶことで「セッション中に2人以上いたか」を判定できる。
 * @returns {boolean} 変更があったか
 */
function noteChannelPopulation(data, guildId, channelId, humans) {
  const g = data.guilds[guildId];
  if (!g || !Number.isFinite(humans)) return false;
  const count = Math.max(0, Math.floor(humans));
  let changed = false;
  for (const session of Object.values(g.voiceSessions)) {
    if (session.channelId !== channelId) continue;
    if ((session.peakHumans || 0) < count) {
      session.peakHumans = count;
      changed = true;
    }
  }
  return changed;
}

function valuesFor(data, guildId, type) {
  const g = data.guilds[guildId];
  if (!g) return {};
  if (type === 'voice') return g.voiceSeconds;
  if (type === 'xp') return g.xp || {};
  return g.messages;
}

/** 値の降順（同点は userId 順で安定させる）に並べた [{ userId, value }] */
function buildRanking(data, guildId, type) {
  return Object.entries(valuesFor(data, guildId, type))
    .filter(([, value]) => value > 0)
    .map(([userId, value]) => ({ userId, value }))
    .sort((a, b) => b.value - a.value || (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
}

/** そのユーザーの順位（1始まり）と値。記録が無ければ null */
function rankOf(entries, userId) {
  const idx = entries.findIndex((e) => e.userId === userId);
  if (idx < 0) return null;
  return { rank: idx + 1, value: entries[idx].value };
}

/** トップ limit 件と、実行者自身の順位情報（トップ圏外でも返す） */
function topWithSelf(data, guildId, type, selfId, limit = TOP_LIMIT) {
  const entries = buildRanking(data, guildId, type);
  return {
    total: entries.length,
    top: entries.slice(0, limit),
    self: rankOf(entries, selfId),
  };
}

// ---- レベル制（XP） ----

/** レベル L から L+1 に上がるのに必要な XP（MEE6 系の曲線） */
function xpNeededForLevel(level) {
  const l = Math.max(0, Math.floor(level));
  return 5 * l * l + 50 * l + 100;
}

/** レベル L に到達するまでの累計 XP */
function levelStartXp(level) {
  let total = 0;
  for (let l = 0; l < Math.max(0, Math.floor(level)); l++) total += xpNeededForLevel(l);
  return total;
}

/** 累計 XP からレベルと進捗を求める */
function levelFromXp(xp) {
  const total = Math.max(0, Math.floor(xp) || 0);
  let level = 0;
  while (levelStartXp(level + 1) <= total) level++;
  const start = levelStartXp(level);
  const needed = xpNeededForLevel(level);
  return {
    level,
    xpIntoLevel: total - start,
    xpNeeded: needed,
    nextLevelStart: start + needed,
  };
}

/** 1ギルド分の初期 XP 種付け（発言数・ボイス時間から換算） */
function seedXpForGuild(guild) {
  const xp = {};
  const userIds = new Set([...Object.keys(guild.messages || {}), ...Object.keys(guild.voiceSeconds || {})]);
  for (const userId of userIds) {
    const fromMessages = (guild.messages[userId] || 0) * SEED_XP_PER_MESSAGE;
    const fromVoice = Math.floor((guild.voiceSeconds[userId] || 0) / 60) * SEED_XP_PER_VOICE_MINUTE;
    const total = fromMessages + fromVoice;
    if (total > 0) xp[userId] = total;
  }
  return xp;
}

/** XP を加算する。加算後の累計とレベルアップ有無を返す */
function addXp(data, guildId, userId, amount) {
  const g = ensureGuild(data, guildId);
  if (!g.xp) g.xp = {};
  const before = g.xp[userId] || 0;
  const gain = Math.max(0, Math.floor(amount) || 0);
  const after = before + gain;
  if (after > 0) g.xp[userId] = after;
  const beforeLevel = levelFromXp(before).level;
  const afterLevel = levelFromXp(after).level;
  return { xp: after, gained: gain, level: afterLevel, leveledUp: afterLevel > beforeLevel };
}

/** そのユーザーの XP・レベル・順位（記録が無ければ xp 0 / rank null） */
function xpStanding(data, guildId, userId) {
  const g = data.guilds[guildId];
  const xp = g?.xp?.[userId] || 0;
  const entries = buildRanking(data, guildId, 'xp');
  const self = rankOf(entries, userId);
  return {
    xp,
    rank: self ? self.rank : null,
    total: entries.length,
    ...levelFromXp(xp),
  };
}

function withCommas(n) {
  return String(Math.max(0, Math.floor(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 発言数の表示（例: 1,234 件） */
function formatMessageCount(n) {
  return `${withCommas(n)} 件`;
}

/** ボイス滞在時間の表示（例: 12時間34分。1分未満は「1分未満」） */
function formatVoiceDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0 && m > 0) return `${h}時間${m}分`;
  if (h > 0) return `${h}時間`;
  if (m > 0) return `${m}分`;
  return '1分未満';
}

module.exports = {
  FORMAT_VERSION,
  MAX_SESSION_MS,
  TOP_LIMIT,
  MESSAGE_XP_MIN,
  MESSAGE_XP_MAX,
  MESSAGE_XP_DAILY_CAP,
  MESSAGE_XP_MIN_LENGTH,
  VOICE_XP_PER_MINUTE,
  VOICE_XP_MIN_PEAK_HUMANS,
  SEED_XP_PER_MESSAGE,
  SEED_XP_PER_VOICE_MINUTE,
  emptyData,
  sanitize,
  addMessage,
  settleVoiceSession,
  applyVoiceTransition,
  sessionPeakHumans,
  noteChannelPopulation,
  buildRanking,
  rankOf,
  topWithSelf,
  xpNeededForLevel,
  levelStartXp,
  levelFromXp,
  seedXpForGuild,
  addXp,
  xpStanding,
  formatMessageCount,
  formatVoiceDuration,
};
