'use strict';

// tempVC（一時ボイスチャンネル）の設定・所有記録ストアと判定ロジック。
//
// ・サーバー設定: guilds[guildId] = { lobbyId, categoryId }（ロビーVCと作成先カテゴリ）
// ・所有記録: channels[channelId] = { guildId, ownerId, createdAt }
// ・保存は utils/json-store.js 経由（data ブランチの temp-vc.json に永続化される）
// ・実際のチャンネル作成・移動・削除は events/temp-vc-voice.js が担当する

const path = require('node:path');
const { createJsonStore } = require('./json-store');

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const st = createJsonStore({
  file: 'temp-vc.json',
  label: 'temp-vc',
  localFile: process.env.TEMP_VC_LOCAL_PATH || path.join(__dirname, '..', 'data', 'temp-vc.json'),
  empty: () => ({ version: 1, guilds: {}, channels: {} }),
  sanitize(raw) {
    if (!isPlainObject(raw) || !isPlainObject(raw.guilds) || !isPlainObject(raw.channels)) {
      throw new Error('temp-vc.json の形式が正しくありません');
    }
    const out = { version: 1, guilds: {}, channels: {} };
    for (const [guildId, g] of Object.entries(raw.guilds)) {
      if (!isPlainObject(g)) continue;
      if (typeof g.lobbyId !== 'string' || typeof g.categoryId !== 'string') continue;
      out.guilds[guildId] = {
        lobbyId: g.lobbyId,
        categoryId: g.categoryId,
        counter: typeof g.counter === 'number' ? g.counter : 0,
      };
    }
    for (const [channelId, c] of Object.entries(raw.channels)) {
      if (!isPlainObject(c)) continue;
      if (typeof c.guildId !== 'string' || typeof c.ownerId !== 'string') continue;
      out.channels[channelId] = {
        guildId: c.guildId,
        ownerId: c.ownerId,
        createdAt: typeof c.createdAt === 'number' ? c.createdAt : 0,
      };
    }
    return out;
  },
  count: (d) => Object.keys(d.channels).length,
});

// ===== サーバー設定 =====

function getGuildConfig(guildId) {
  const g = st.data.guilds[guildId];
  return g ? { ...g } : null;
}

function setGuildConfig(guildId, { lobbyId, categoryId }) {
  const counter = st.data.guilds[guildId]?.counter ?? 0;
  st.data.guilds[guildId] = { lobbyId, categoryId, counter };
  st.markDirty();
}

function removeGuildConfig(guildId) {
  if (!st.data.guilds[guildId]) return false;
  delete st.data.guilds[guildId];
  // そのサーバーの所有記録も一緒に消す（チャンネル自体は残るが、以後は管理対象外）
  for (const [channelId, c] of Object.entries(st.data.channels)) {
    if (c.guildId === guildId) delete st.data.channels[channelId];
  }
  st.markDirty();
  return true;
}

// ===== 所有記録 =====

function getTempChannel(channelId) {
  const c = st.data.channels[channelId];
  return c ? { channelId, ...c } : null;
}

function recordTempChannel(channelId, { guildId, ownerId }) {
  st.data.channels[channelId] = { guildId, ownerId, createdAt: Date.now() };
  st.markDirty();
}

function setOwner(channelId, ownerId) {
  const c = st.data.channels[channelId];
  if (!c) return false;
  c.ownerId = ownerId;
  st.markDirty();
  return true;
}

function forgetTempChannel(channelId) {
  if (!st.data.channels[channelId]) return false;
  delete st.data.channels[channelId];
  st.markDirty();
  return true;
}

/** そのサーバーで userId が所有している一時VC（あれば channelId、無ければ null） */
function findOwnedChannel(guildId, userId) {
  for (const [channelId, c] of Object.entries(st.data.channels)) {
    if (c.guildId === guildId && c.ownerId === userId) return channelId;
  }
  return null;
}

function listTempChannels(guildId = null) {
  return Object.entries(st.data.channels)
    .filter(([, c]) => guildId === null || c.guildId === guildId)
    .map(([channelId, c]) => ({ channelId, ...c }));
}

// ===== 判定（純粋関数） =====

/**
 * 一時VCの既定名。サーバーごとの連番で「VC#1」「VC#2」…を返す。
 * 番号は永続化されるため、再起動をまたいでも重複しない。
 * 名前はオーナーが /vc rename で自由に変更できる。
 */
function nextChannelName(guildId) {
  const g = st.data.guilds[guildId];
  if (!g) return 'VC#1';
  g.counter = (typeof g.counter === 'number' ? g.counter : 0) + 1;
  st.markDirty();
  return `VC#${g.counter}`;
}

/**
 * ロビーに参加したときの動きを決める。
 * 既に自分の部屋を持っていれば作り直さず、そこへ移動する。
 */
function decideJoinAction({ joinedChannelId, config, ownedChannelId }) {
  if (!config || joinedChannelId !== config.lobbyId) return 'none';
  return ownedChannelId ? 'move-existing' : 'create';
}

/** 一時VCから人が減ったときの動きを決める（0人なら削除） */
function decideLeaveAction({ leftChannelId, memberCountAfter }) {
  if (!leftChannelId) return 'keep';
  return memberCountAfter <= 0 ? 'delete' : 'keep';
}

/** userId がその一時VCのオーナーか */
function isOwner(record, userId) {
  return Boolean(record) && record.ownerId === userId;
}

module.exports = {
  getGuildConfig,
  setGuildConfig,
  removeGuildConfig,
  getTempChannel,
  recordTempChannel,
  setOwner,
  forgetTempChannel,
  findOwnedChannel,
  listTempChannels,
  nextChannelName,
  decideJoinAction,
  decideLeaveAction,
  isOwner,
  store: st,
  setSaveHandler: st.setSaveHandler,
  importRecords: st.importRecords,
  flush: st.flush,
};
