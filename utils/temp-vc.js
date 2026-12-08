'use strict';

// tempVC（一時ボイスチャンネル）の設定・所有記録ストアと判定ロジック。
//
// ・1サーバーに複数のロビー（セットアップ）を持てる。
//   setups: [{ setupId, lobbyId, categoryId, baseName }]
//   baseName はそのロビーから作られる部屋の既定名（コマンドで設定する）
// ・所有記録: channels[channelId] = { guildId, setupId, ownerId, createdAt }
// ・保存は utils/json-store.js 経由（data ブランチの temp-vc.json に永続化される）
// ・実際のチャンネル作成・移動・削除は events/temp-vc-voice.js が担当する

const path = require('node:path');
const { createJsonStore } = require('./json-store');

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const sanitizeSetup = (s) => {
  if (!isPlainObject(s)) return null;
  if (typeof s.lobbyId !== 'string' || typeof s.categoryId !== 'string') return null;
  return {
    setupId: typeof s.setupId === 'string' ? s.setupId : s.lobbyId,
    lobbyId: s.lobbyId,
    categoryId: s.categoryId,
    baseName: typeof s.baseName === 'string' && s.baseName ? s.baseName : 'VC',
  };
};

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
      if (!isPlainObject(g) || !Array.isArray(g.setups)) continue;
      const setups = g.setups.map(sanitizeSetup).filter(Boolean);
      if (setups.length) out.guilds[guildId] = { setups };
    }
    for (const [channelId, c] of Object.entries(raw.channels)) {
      if (!isPlainObject(c)) continue;
      if (typeof c.guildId !== 'string' || typeof c.ownerId !== 'string') continue;
      out.channels[channelId] = {
        guildId: c.guildId,
        setupId: typeof c.setupId === 'string' ? c.setupId : '',
        ownerId: c.ownerId,
        createdAt: typeof c.createdAt === 'number' ? c.createdAt : 0,
      };
    }
    return out;
  },
  count: (d) => Object.keys(d.channels).length,
});

// ===== セットアップ（ロビー）管理 =====

function listSetups(guildId) {
  return (st.data.guilds[guildId]?.setups ?? []).map((s) => ({ ...s }));
}

/** ロビーのチャンネルIDからセットアップを引く */
function findSetupByLobby(guildId, lobbyId) {
  const s = (st.data.guilds[guildId]?.setups ?? []).find((x) => x.lobbyId === lobbyId);
  return s ? { ...s } : null;
}

function addSetup(guildId, { lobbyId, categoryId, baseName }) {
  if (!st.data.guilds[guildId]) st.data.guilds[guildId] = { setups: [] };
  const setup = { setupId: lobbyId, lobbyId, categoryId, baseName };
  st.data.guilds[guildId].setups.push(setup);
  st.markDirty();
  return { ...setup };
}

/** セットアップを解除する。そのロビーの所有記録も一緒に消す（チャンネル自体は残る） */
function removeSetup(guildId, setupId) {
  const g = st.data.guilds[guildId];
  if (!g) return false;
  const idx = g.setups.findIndex((s) => s.setupId === setupId);
  if (idx < 0) return false;
  g.setups.splice(idx, 1);
  if (!g.setups.length) delete st.data.guilds[guildId];
  for (const [channelId, c] of Object.entries(st.data.channels)) {
    if (c.guildId === guildId && c.setupId === setupId) delete st.data.channels[channelId];
  }
  st.markDirty();
  return true;
}

// ===== 所有記録 =====

function getTempChannel(channelId) {
  const c = st.data.channels[channelId];
  return c ? { channelId, ...c } : null;
}

function recordTempChannel(channelId, { guildId, setupId, ownerId }) {
  st.data.channels[channelId] = { guildId, setupId, ownerId, createdAt: Date.now() };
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

/** そのロビーで userId が所有している一時VC（あれば channelId、無ければ null） */
function findOwnedChannel(guildId, setupId, userId) {
  for (const [channelId, c] of Object.entries(st.data.channels)) {
    if (c.guildId === guildId && c.setupId === setupId && c.ownerId === userId) return channelId;
  }
  return null;
}

function listTempChannels(guildId = null, setupId = null) {
  return Object.entries(st.data.channels)
    .filter(([, c]) => (guildId === null || c.guildId === guildId) && (setupId === null || c.setupId === setupId))
    .map(([channelId, c]) => ({ channelId, ...c }));
}

// ===== 判定（純粋関数） =====

/**
 * 部屋の名前を決める。そのロビーの既定名をそのまま使い、
 * 同じ名前の部屋が稼働中なら「名前#2」「名前#3」…と連番を付ける。
 */
function roomNameFor(baseName, activeNames) {
  const base = String(baseName ?? 'VC').trim() || 'VC';
  const used = new Set(activeNames ?? []);
  if (!used.has(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base}#${i}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${base}#${Date.now()}`;
}

/**
 * ロビーに参加したときの動きを決める。
 * そのロビーで既に自分の部屋を持っていれば作り直さず、そこへ移動する。
 */
function decideJoinAction({ joinedChannelId, setup, ownedChannelId }) {
  if (!setup || joinedChannelId !== setup.lobbyId) return 'none';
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
  listSetups,
  findSetupByLobby,
  addSetup,
  removeSetup,
  getTempChannel,
  recordTempChannel,
  setOwner,
  forgetTempChannel,
  findOwnedChannel,
  listTempChannels,
  roomNameFor,
  decideJoinAction,
  decideLeaveAction,
  isOwner,
  store: st,
  setSaveHandler: st.setSaveHandler,
  importRecords: st.importRecords,
  flush: st.flush,
};
