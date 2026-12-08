'use strict';

// /tempvc — tempVC（一時ボイスチャンネル）のロビー管理。
// 1サーバーに複数のロビーを持てる。各ロビーは専用カテゴリと「部屋の既定名」を持つ。
// setup: カテゴリとロビーVCを作成する（name で部屋の既定名を指定）
// teardown: 指定したロビーを解除する（ロビーと空のカテゴリは削除、人がいる部屋は残る）
// status: ロビーの一覧と稼働中の部屋数を表示する

const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
  InteractionContextType,
  ChannelType,
} = require('discord.js');
const tempVc = require('../../utils/temp-vc.js');
const tempVcVoice = require('../../events/temp-vc-voice.js');

const LOBBY_NAME = '➕ VCを作成';

module.exports = {
  data: new SlashCommandBuilder()
    .setName('tempvc')
    .setDescription('一時ボイスチャンネル（tempVC）のロビーを管理します')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((sub) =>
      sub
        .setName('setup')
        .setDescription('ロビーVCとカテゴリを作成します（複数作れます）')
        .addStringOption((opt) =>
          opt.setName('name').setDescription('このロビーから作られる部屋の既定名（例: ゲーム部屋）').setRequired(true).setMaxLength(90),
        )
        .addStringOption((opt) =>
          opt.setName('category').setDescription('カテゴリ名（省略時は既定名と同じ）').setRequired(false).setMaxLength(100),
        ),
    )
    .addSubcommand((sub) =>
      sub
        .setName('teardown')
        .setDescription('指定したロビーを解除します（人がいる部屋は残ります）')
        .addChannelOption((opt) =>
          opt.setName('lobby').setDescription('解除するロビーVC').setRequired(true).addChannelTypes(ChannelType.GuildVoice),
        ),
    )
    .addSubcommand((sub) => sub.setName('status').setDescription('ロビーの一覧と稼働中の部屋数を表示します')),

  // Bot 再起動時に、空の一時VCと古い記録を掃除する（index.js の復元フック）
  async restoreSessions(client) {
    await tempVcVoice.sweep(client);
  },

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const ephemeral = { flags: MessageFlags.Ephemeral };
    const guild = interaction.guild;

    if (sub === 'status') {
      const setups = tempVc.listSetups(guild.id);
      if (!setups.length) {
        await interaction.reply({ content: 'tempVC のロビーはまだありません。`/tempvc setup` で作れます。', ...ephemeral });
        return;
      }
      const lines = setups.map((s) => {
        const rooms = tempVc.listTempChannels(guild.id, s.setupId).length;
        return `・<#${s.lobbyId}>（既定名「${s.baseName}」／稼働中の部屋: ${rooms}件）`;
      });
      await interaction.reply({ content: `tempVC のロビーは${setups.length}件あります。\n${lines.join('\n')}`, ...ephemeral });
      return;
    }

    if (sub === 'setup') {
      const baseName = interaction.options.getString('name', true).trim();
      const categoryName = (interaction.options.getString('category') || baseName).trim();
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
        const category = await guild.channels.create({ name: categoryName, type: ChannelType.GuildCategory, reason: 'tempVC セットアップ' });
        const lobby = await guild.channels.create({
          name: LOBBY_NAME,
          type: ChannelType.GuildVoice,
          parent: category.id,
          reason: 'tempVC セットアップ',
        });
        tempVc.addSetup(guild.id, { lobbyId: lobby.id, categoryId: category.id, baseName });
        await interaction.reply({
          content: `ロビーを作成しました。\n<#${lobby.id}> に参加すると「${baseName}」という名前のボイスチャンネルが自動で作られます（同時に複数ある場合は ${baseName}#2 のように連番が付きます）。\n部屋の操作は \`/vc\` コマンドでできます。`,
          ...ephemeral,
        });
      } catch (error) {
        console.error('[tempvc] セットアップに失敗しました:', error);
        await interaction.reply({ content: 'セットアップに失敗しました。Botの権限（チャンネルの管理）を確認してください。', ...ephemeral });
      }
      return;
    }

    if (sub === 'teardown') {
      const lobbyChannel = interaction.options.getChannel('lobby', true);
      const setup = tempVc.findSetupByLobby(guild.id, lobbyChannel.id);
      if (!setup) {
        await interaction.reply({ content: 'そのチャンネルは tempVC のロビーではありません。', ...ephemeral });
        return;
      }
      tempVc.removeSetup(guild.id, setup.setupId);
      try {
        const lobby = await guild.channels.fetch(setup.lobbyId).catch(() => null);
        if (lobby) await lobby.delete('tempVC teardown');
        const category = await guild.channels.fetch(setup.categoryId).catch(() => null);
        if (category && category.children.cache.size === 0) await category.delete('tempVC teardown');
      } catch { /* 消せなくても設定解除は完了している */ }
      await interaction.reply({
        content: `ロビー <#${setup.lobbyId}>（既定名「${setup.baseName}」）を解除しました。人が残っている一時VCは自動削除されなくなります（手動で削除してください）。`,
        ...ephemeral,
      });
      return;
    }
  },
};
