'use strict';

// /remind の純粋ロジック（時刻計算・データ操作・整形）。Discord や保存には触らない。
// 保存データ（reminders.json）の形式:
// {
//   "version": 1,
//   "reminders": [
//     { "id": "m3x...", "userId": "...", "channelId": "...", "guildId": "..." | null,
//       "content": "牛乳を買う", "fireAt": 1760000000000, "createdAt": 1759990000000 }
//   ]
// }
// list の番号は「そのユーザーの分を fireAt 順に並べたときの順番」で、cancel も同じ番号で受ける。

const FORMAT_VERSION = 1;

const UNIT_MS = {
  minutes: 60 * 1000,
  hours: 60 * 60 * 1000,
  days: 24 * 60 * 60 * 1000,
};
const UNIT_LABELS = { minutes: '分', hours: '時間', days: '日' };

const MAX_PER_USER = 20;                    // 1人あたりの未発火の上限
const MAX_DURATION_MS = 30 * UNIT_MS.days;  // 期間の上限は30日
const MAX_CONTENT_LENGTH = 500;

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 空データ */
function emptyData() {
  return { version: FORMAT_VERSION, reminders: [] };
}

/**
 * amount × unit から発火時刻を計算する。
 * @returns {{ ok: true, fireAt: number } | { ok: false, reason: string }}
 */
function computeFireAt(now, amount, unit) {
  if (!Object.prototype.hasOwnProperty.call(UNIT_MS, unit)) {
    return { ok: false, reason: '単位は 分 / 時間 / 日 から選んでください。' };
  }
  if (!Number.isInteger(amount) || amount < 1) {
    return { ok: false, reason: '数値は1以上の整数で指定してください。' };
  }
  const duration = amount * UNIT_MS[unit];
  if (duration > MAX_DURATION_MS) {
    return { ok: false, reason: '期間は30日までです。' };
  }
  const fireAt = now + duration;
  if (fireAt <= now) {
    return { ok: false, reason: '未来の時刻になるよう指定してください。' };
  }
  return { ok: true, fireAt };
}

/** 読み込んだ生データを検証して整える。不正なエントリは落とす。全体の形が違えば例外 */
function sanitize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('reminders.json の形式が正しくありません');
  }
  const out = emptyData();
  if (raw.reminders === undefined) return out;
  if (!Array.isArray(raw.reminders)) {
    throw new Error('reminders.json の形式が正しくありません');
  }
  for (const r of raw.reminders) {
    if (!r || typeof r !== 'object') continue;
    if (typeof r.id !== 'string' || !r.id) continue;
    if (typeof r.userId !== 'string' || !r.userId) continue;
    if (typeof r.channelId !== 'string' || !r.channelId) continue;
    if (typeof r.content !== 'string' || !r.content) continue;
    if (!Number.isFinite(r.fireAt)) continue;
    out.reminders.push({
      id: r.id,
      userId: r.userId,
      channelId: r.channelId,
      guildId: typeof r.guildId === 'string' ? r.guildId : null,
      content: r.content.slice(0, MAX_CONTENT_LENGTH),
      fireAt: r.fireAt,
      createdAt: Number.isFinite(r.createdAt) ? r.createdAt : 0,
    });
  }
  return out;
}

/**
 * リマインダーを追加する。1人あたり MAX_PER_USER 件まで。
 * @returns {{ ok: true } | { ok: false, reason: 'limit' }}
 */
function addReminder(data, entry) {
  const mine = data.reminders.filter((r) => r.userId === entry.userId);
  if (mine.length >= MAX_PER_USER) return { ok: false, reason: 'limit' };
  data.reminders.push(entry);
  return { ok: true };
}

/** そのユーザーの未発火分を発火時刻順に返す（list の番号はこの並びの 1 始まり） */
function listForUser(data, userId) {
  return data.reminders
    .filter((r) => r.userId === userId)
    .sort((a, b) => a.fireAt - b.fireAt || a.createdAt - b.createdAt);
}

/**
 * list の番号（1始まり）で自分のリマインダーを取り消す。
 * @returns {object|null} 取り消したエントリ。番号が範囲外なら null
 */
function cancelByNumber(data, userId, number) {
  if (!Number.isInteger(number) || number < 1) return null;
  const mine = listForUser(data, userId);
  const target = mine[number - 1];
  if (!target) return null;
  data.reminders = data.reminders.filter((r) => r.id !== target.id);
  return target;
}

/** 期限到来分をデータから取り除いて返す（発火時刻順） */
function takeDue(data, now) {
  const due = data.reminders
    .filter((r) => r.fireAt <= now)
    .sort((a, b) => a.fireAt - b.fireAt || a.createdAt - b.createdAt);
  if (due.length > 0) {
    const ids = new Set(due.map((r) => r.id));
    data.reminders = data.reminders.filter((r) => !ids.has(r.id));
  }
  return due;
}

/** JST の「2026/11/30（月） 00:30」表記（環境のタイムゾーンに依存しないよう UTC+9 で固定する） */
function formatJst(ts) {
  const d = new Date(ts + JST_OFFSET_MS);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const w = WEEKDAYS[d.getUTCDay()];
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${y}/${m}/${day}（${w}） ${hh}:${mm}`;
}

module.exports = {
  FORMAT_VERSION,
  UNIT_MS,
  UNIT_LABELS,
  MAX_PER_USER,
  MAX_DURATION_MS,
  MAX_CONTENT_LENGTH,
  emptyData,
  computeFireAt,
  sanitize,
  addReminder,
  listForUser,
  cancelByNumber,
  takeDue,
  formatJst,
};
