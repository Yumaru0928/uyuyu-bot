'use strict';

// ロールパネル（ボタン式／ドロップダウン式のセルフロール付与パネル）の
// 設定ストア・コンポーネント生成・付け外し処理。
//
// ・パネルはサーバーごとに複数作れる。管理は名前（name）で行い、内部IDはランダム文字列。
// ・保存は utils/json-store.js 経由（data ブランチの role-panels.json に永続化される）
// ・パネルのメッセージへのボタン／セレクト操作は index.js から handleRolePanelInteraction に流れてくる

const path = require('node:path');
const crypto = require('node:crypto');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder } = require('discord.js');
const { createJsonStore } = require('./json-store');

const MAX_ITEMS = 25; // ボタン（5×5行）・セレクトの選択肢とも Discord の上限が25
const CUSTOM_ID_PREFIX = 'rolepanel:';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const st = createJsonStore({
  file: 'role-panels.json',
  label: 'role-panels',
  localFile: process.env.ROLE_PANEL_LOCAL_PATH || path.join(__dirname, '..', 'data', 'role-panels.json'),
  empty: () => ({ version: 1, panels: {} }),
  sanitize(raw) {
    if (!isPlainObject(raw) || !isPlainObject(raw.panels)) {
      throw new Error('role-panels.json の形式が正しくありません');
    }
    const out = { version: 1, panels: {} };
    for (const [panelId, p] of Object.entries(raw.panels)) {
      if (!isPlainObject(p)) continue;
      if (typeof p.guildId !== 'string' || typeof p.name !== 'string' || !p.name) continue;
      if (p.style !== 'button' && p.style !== 'select') continue;
      const items = [];
      if (Array.isArray(p.items)) {
        for (const item of p.items) {
          if (!isPlainObject(item) || typeof item.roleId !== 'string') continue;
          items.push({
            roleId: item.roleId,
            label: typeof item.label === 'string' && item.label ? item.label : null,
            emoji: typeof item.emoji === 'string' && item.emoji ? item.emoji : null,
          });
          if (items.length >= MAX_ITEMS) break;
        }
      }
      out.panels[panelId] = {
        guildId: p.guildId,
        name: p.name,
        title: typeof p.title === 'string' && p.title ? p.title : p.name,
        description: typeof p.description === 'string' && p.description ? p.description : null,
        style: p.style,
        channelId: typeof p.channelId === 'string' ? p.channelId : null,
        messageId: typeof p.messageId === 'string' ? p.messageId : null,
        items,
        createdBy: typeof p.createdBy === 'string' ? p.createdBy : null,
        updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : 0,
      };
    }
    return out;
  },
  count: (d) => Object.keys(d.panels).length,
});

/** パネルIDを新規発行する */
function newPanelId() {
  return crypto.randomBytes(4).toString('hex');
}

/** IDでパネルを引く（無ければ null）。panelId も含めて返す */
function getPanel(panelId) {
  const panel = st.data.panels[panelId];
  return panel ? { panelId, ...panel } : null;
}

/** サーバー内のパネルを名前で引く（無ければ null） */
function findPanelByName(guildId, name) {
  for (const [panelId, panel] of Object.entries(st.data.panels)) {
    if (panel.guildId === guildId && panel.name === name) return { panelId, ...panel };
  }
  return null;
}

/** サーバーのパネル一覧 */
function listPanels(guildId) {
  return Object.entries(st.data.panels)
    .filter(([, p]) => p.guildId === guildId)
    .map(([panelId, p]) => ({ panelId, ...p }));
}

/** パネルを作成する。同名があれば例外 */
function createPanel({ guildId, name, title, description, style, createdBy }) {
  if (findPanelByName(guildId, name)) throw new Error(`「${name}」という名前のパネルは既にあります`);
  const panelId = newPanelId();
  st.data.panels[panelId] = {
    guildId,
    name,
    title: title || name,
    description: description || null,
    style,
    channelId: null,
    messageId: null,
    items: [],
    createdBy: createdBy ?? null,
    updatedAt: Date.now(),
  };
  st.markDirty();
  return getPanel(panelId);
}

/** パネルに項目（ロール）を追加する。検証エラーは例外で伝える */
function addItem(panelId, { roleId, label, emoji }) {
  const panel = st.data.panels[panelId];
  if (!panel) throw new Error('パネルが見つかりません');
  if (panel.items.length >= MAX_ITEMS) throw new Error(`項目は最大${MAX_ITEMS}件までです`);
  if (panel.items.some((i) => i.roleId === roleId)) throw new Error('そのロールは既にパネルに入っています');
  panel.items.push({ roleId, label: label || null, emoji: emoji || null });
  panel.updatedAt = Date.now();
  st.markDirty();
  return getPanel(panelId);
}

/** パネルから項目を外す。外せたら true */
function removeItem(panelId, roleId) {
  const panel = st.data.panels[panelId];
  if (!panel) return false;
  const before = panel.items.length;
  panel.items = panel.items.filter((i) => i.roleId !== roleId);
  if (panel.items.length === before) return false;
  panel.updatedAt = Date.now();
  st.markDirty();
  return true;
}

/** 送信先（チャンネル・メッセージID）を記録する */
function setSent(panelId, channelId, messageId) {
  const panel = st.data.panels[panelId];
  if (!panel) return;
  panel.channelId = channelId;
  panel.messageId = messageId;
  panel.updatedAt = Date.now();
  st.markDirty();
}

/** パネルを削除する。削除したパネル（送信先つき）を返す */
function deletePanel(panelId) {
  const panel = getPanel(panelId);
  if (!panel) return null;
  delete st.data.panels[panelId];
  st.markDirty();
  return panel;
}

/**
 * パネルに入れられるロールかの検証（純粋関数）。
 * role は { id, guildId, managed, editable } を持つオブジェクトを想定。
 * 問題なければ null、あれば理由の文字列を返す。
 */
function validateRole(role) {
  if (!role) return 'ロールが見つかりません';
  if (role.id === role.guildId) return '@everyone はパネルに入れられません';
  if (role.managed) return 'Bot や連携サービスが管理しているロールは入れられません';
  if (!role.editable) return 'そのロールは Bot のロールより上にあるため、Bot では付け外しできません';
  return null;
}

/** 付け外しの向きを決める（純粋関数） */
function toggleAction(hasRole) {
  return hasRole ? 'remove' : 'add';
}

// ===== コンポーネント生成 =====

function buttonCustomId(panelId, roleId) {
  return `${CUSTOM_ID_PREFIX}b:${panelId}:${roleId}`;
}

function selectCustomId(panelId) {
  return `${CUSTOM_ID_PREFIX}s:${panelId}`;
}

/** customId がロールパネルのものか */
function isRolePanelInteraction(customId) {
  return typeof customId === 'string' && customId.startsWith(CUSTOM_ID_PREFIX);
}

/** ボタンの customId を分解する。形式が違えば null */
function parseButtonCustomId(customId) {
  const parts = String(customId).split(':');
  if (parts.length !== 4 || parts[0] !== 'rolepanel' || parts[1] !== 'b') return null;
  return { panelId: parts[2], roleId: parts[3] };
}

/** セレクトの customId を分解する。形式が違えば null */
function parseSelectCustomId(customId) {
  const parts = String(customId).split(':');
  if (parts.length !== 3 || parts[0] !== 'rolepanel' || parts[1] !== 's') return null;
  return { panelId: parts[2] };
}

/**
 * パネルの送信ペイロード（Embed＋コンポーネント）を作る。
 * roleName(roleId) で表示名を引く（引けない場合は既定の表示にする）。
 */
function buildPanelPayload(panel, roleName = () => null) {
  const embed = new EmbedBuilder()
    .setTitle(panel.title)
    .setColor(0x5865f2);
  if (panel.description) embed.setDescription(panel.description);

  const labelOf = (item) => item.label || roleName(item.roleId) || 'ロール';

  if (panel.style === 'select') {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(selectCustomId(panel.panelId))
      .setPlaceholder('ロールを選ぶと付け外しできます')
      .setMinValues(1)
      .setMaxValues(Math.min(panel.items.length, MAX_ITEMS))
      .addOptions(panel.items.map((item) => {
        const opt = { label: labelOf(item).slice(0, 100), value: item.roleId };
        if (item.emoji) opt.emoji = item.emoji;
        return opt;
      }));
    return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] };
  }

  const rows = [];
  for (let i = 0; i < panel.items.length; i += 5) {
    const row = new ActionRowBuilder();
    for (const item of panel.items.slice(i, i + 5)) {
      const button = new ButtonBuilder()
        .setCustomId(buttonCustomId(panel.panelId, item.roleId))
        .setLabel(labelOf(item).slice(0, 80))
        .setStyle(ButtonStyle.Secondary);
      if (item.emoji) {
        try { button.setEmoji(item.emoji); } catch { /* 不正な絵文字は無視 */ }
      }
      row.addComponents(button);
    }
    rows.push(row);
  }
  return { embeds: [embed], components: rows };
}

// ===== 付け外しの実行 =====

/**
 * 1件のロールを付け外しする。結果の文字列を返す。
 * member / role は discord.js のオブジェクトを想定。
 */
async function toggleRole(member, role) {
  const has = member.roles.cache.has(role.id);
  if (toggleAction(has) === 'add') {
    await member.roles.add(role.id);
    return `✅ <@&${role.id}> を付けました`;
  }
  await member.roles.remove(role.id);
  return `➖ <@&${role.id}> を外しました`;
}

/** ボタン／セレクトのインタラクションを処理する（index.js から呼ばれる） */
async function handleRolePanelInteraction(interaction) {
  const { MessageFlags } = require('discord.js');
  const replyError = async (content) => {
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  };

  let panel = null;
  let roleIds = [];
  if (interaction.isButton()) {
    const parsed = parseButtonCustomId(interaction.customId);
    if (!parsed) return;
    panel = getPanel(parsed.panelId);
    roleIds = [parsed.roleId];
  } else if (interaction.isStringSelectMenu()) {
    const parsed = parseSelectCustomId(interaction.customId);
    if (!parsed) return;
    panel = getPanel(parsed.panelId);
    roleIds = interaction.values ?? [];
  } else {
    return;
  }

  if (!panel || panel.guildId !== interaction.guildId) {
    await replyError('このパネルは削除されているため使えません。');
    return;
  }

  const results = [];
  for (const roleId of roleIds) {
    const item = panel.items.find((i) => i.roleId === roleId);
    if (!item) {
      results.push(`⚠️ そのロールはパネルから外されています`);
      continue;
    }
    const role = interaction.guild.roles.cache.get(roleId);
    const problem = validateRole(role ? { id: role.id, guildId: interaction.guildId, managed: role.managed, editable: role.editable } : null);
    if (problem) {
      results.push(`⚠️ <@&${roleId}>: ${problem}`);
      continue;
    }
    try {
      results.push(await toggleRole(interaction.member, role));
    } catch {
      results.push(`⚠️ <@&${roleId}>: 付け外しに失敗しました（Botの権限を確認してください）`);
    }
  }

  if (results.length && !interaction.replied && !interaction.deferred) {
    await interaction.reply({ content: results.join('\n'), flags: MessageFlags.Ephemeral }).catch(() => {});
  }
}

module.exports = {
  MAX_ITEMS,
  CUSTOM_ID_PREFIX,
  getPanel,
  findPanelByName,
  listPanels,
  createPanel,
  addItem,
  removeItem,
  setSent,
  deletePanel,
  validateRole,
  toggleAction,
  buttonCustomId,
  selectCustomId,
  isRolePanelInteraction,
  parseButtonCustomId,
  parseSelectCustomId,
  buildPanelPayload,
  toggleRole,
  handleRolePanelInteraction,
  store: st,
  setSaveHandler: st.setSaveHandler,
  importRecords: st.importRecords,
  flush: st.flush,
};
