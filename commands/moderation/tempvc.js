'use strict';

// /tempvc — tempVC（一時ボイスチャンネル）のセットアップ管理。
// setup: カテゴリ「一時VC」とロビー「➕ VCを作成」を作って設定を保存する
// teardown: 設定を解除する（ロビーと空のカテゴリは削除、人がいる部屋はそのまま残す）
// status: 設定と稼働中の部屋数を表示する

const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
  InteractionContextType,
  ChannelType,
} = require('discord.js');
const tempVc = require('../../utils/temp-vc.js');
const tempVcVoice = require('../../events/temp-vc-voice.js');

const CATEGORY_NAME = '一時VC';
const LOBBY_NAME = '➕ VCを作成';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('tempvc')
    .setDescription('一時ボイスチャンネル（tempVC）のセットアップを管理します')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((sub) => sub.setName('setup').setDescription('ロビーVCとカテゴリを作成して tempVC を有効にします'))
    .addSubcommand((sub) => sub.setName('teardown').setDescription('tempVC を無効にします（ロビーは削除、人がいる部屋は残ります）'))
    .addSubcommand((sub) => sub.setName('status').setDescription('tempVC の設定状態を表示します'))
    .addSubcommandGroup((group) =>
      group
        .setName('name')
        .setDescription('部屋の既定名を管理します（複数登録でき、順番に使われます）')
        .addSubcommand((sub) =>
          sub
            .setName('add')
            .setDescription('既定名を追加します')
            .addStringOption((opt) => opt.setName('name').setDescription('追加する名前').setRequired(true).setMaxLength(100)),
        )
        .addSubcommand((sub) =>
          sub
            .setName('remove')
            .setDescription('既定名を削除します')
            .addStringOption((opt) => opt.setName('name').setDescription('削除する名前').setRequired(true).setMaxLength(100)),
        )
        .addSubcommand((sub) => sub.setName('list').setDescription('登録されている既定名を表示します')),
    ),

  // Bot 再起動時に、空の一時VCと古い記録を掃除する（index.js の復元フック）
  async restoreSessions(client) {
    await tempVcVoice.sweep(client);
  },

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const group = interaction.options.getSubcommandGroup(false);
    const ephemeral = { flags: MessageFlags.Ephemeral };
    const guild = interaction.guild;

    if (group === 'name') {
      if (!tempVc.getGuildConfig(guild.id)) {
        await interaction.reply({ content: 'tempVC はまだセットアップされていません。先に `/tempvc setup` を実行してください。', ...ephemeral });
        return;
      }
      if (sub === 'list') {
        const names = tempVc.getNames(guild.id);
        const config = tempVc.getGuildConfig(guild.id);
        if (!names.length) {
          await interaction.reply({ content: '既定名は登録されていません（部屋名は VC#1、VC#2… の連番になります）。', ...ephemeral });
          return;
        }
        const nextIdx = (config.counter ?? 0) % names.length;
        const lines = names.map((n, i) => `${i + 1}. ${n}${i === nextIdx ? ' ← 次はこれ' : ''}`);
        await interaction.reply({ content: `登録されている既定名（${names.length}件、順番に使われます）:\n${lines.join('\n')}`, ...ephemeral });
        return;
      }
      const name = interaction.options.getString('name', true);
      if (sub === 'add') {
        if (tempVc.getNames(guild.id).includes(name.trim())) {
          await interaction.reply({ content: `「${name}」は既に登録されています。`, ...ephemeral });
          return;
        }
        const added = tempVc.addName(guild.id, name);
        await interaction.reply({
          content: added
            ? `既定名「${name.trim()}」を追加しました（現在${tempVc.getNames(guild.id).length}件）。`
            : `追加できませんでした（上限は${tempVc.MAX_NAMES}件です）。`,
          ...ephemeral,
        });
        return;
      }
      if (sub === 'remove') {
        const removed = tempVc.removeName(guild.id, name);
        await interaction.reply({
          content: removed ? `既定名「${name.trim()}」を削除しました。` : `「${name}」は登録されていません。`,
          ...ephemeral,
        });
        return;
      }
      return;
    }

    if (sub === 'status') {
      const config = tempVc.getGuildConfig(guild.id);
      if (!config) {
        await interaction.reply({ content: 'tempVC はまだセットアップされていません。', ...ephemeral });
        return;
      }
      const rooms = tempVc.listTempChannels(guild.id);
      await interaction.reply({
        content: `tempVC は有効です。\nロビー: <#${config.lobbyId}>\n稼働中の一時VC: ${rooms.length}件`,
        ...ephemeral,
      });
      return;
    }

    if (sub === 'setup') {
      if (tempVc.getGuildConfig(guild.id)) {
        await interaction.reply({
          content: 'tempVC は既にセットアップされています。やり直す場合は先に `/tempvc teardown` を実行してください。',
          ...ephemeral,
        });
        return;
      }
      const me = guild.members.me;
      const missing = [];
      if (!me?.permissions.has(PermissionFlagsBits.ManageChannels)) missing.push('チャンネルの管理');
      if (!me?.permissions.has(PermissionFlagsBits.MoveMembers)) missing.push('メンバーを移動');
      if (missing.length) {
        await interaction.reply({
          content: `Botに次の権限がないため、セットアップできません: ${missing.join('、')}`,
          ...ephemeral,
        });
        return;
      }
      try {
        const category = await guild.channels.create({ name: CATEGORY_NAME, type: ChannelType.GuildCategory, reason: 'tempVC セットアップ' });
        const lobby = await guild.channels.create({
          name: LOBBY_NAME,
          type: ChannelType.GuildVoice,
          parent: category.id,
          reason: 'tempVC セットアップ',
        });
        tempVc.setGuildConfig(guild.id, { lobbyId: lobby.id, categoryId: category.id });
        await interaction.reply({
          content: `tempVC を有効にしました。\n<#${lobby.id}> に参加すると、自分のボイスチャンネルが自動で作られます。\n部屋の操作は \`/vc\` コマンドでできます。`,
          ...ephemeral,
        });
      } catch (error) {
        console.error('[tempvc] セットアップに失敗しました:', error);
        await interaction.reply({ content: 'セットアップに失敗しました。Botの権限（チャンネルの管理）を確認してください。', ...ephemeral });
      }
      return;
    }

    if (sub === 'teardown') {
      const config = tempVc.getGuildConfig(guild.id);
      if (!config) {
        await interaction.reply({ content: 'tempVC はセットアップされていません。', ...ephemeral });
        return;
      }
      tempVc.removeGuildConfig(guild.id);
      // ロビーは削除、カテゴリは空なら削除する
      try {
        const lobby = await guild.channels.fetch(config.lobbyId).catch(() => null);
        if (lobby) await lobby.delete('tempVC teardown');
        const category = await guild.channels.fetch(config.categoryId).catch(() => null);
        if (category && category.children.cache.size === 0) await category.delete('tempVC teardown');
      } catch { /* 消せなくても設定解除は完了している */ }
      await interaction.reply({
        content: 'tempVC を無効にしました。人が残っている一時VCは自動削除されなくなります（手動で削除してください）。',
        ...ephemeral,
      });
      return;
    }
  },
};
