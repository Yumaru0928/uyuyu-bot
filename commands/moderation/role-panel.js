'use strict';

// /role-panel — セルフロールパネル（ボタン式／ドロップダウン式）の管理。
// create → add で項目を入れて、send でチャンネルに投稿する。投稿後の編集は send し直すと反映される。

const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
  InteractionContextType,
  ChannelType,
} = require('discord.js');
const rolePanel = require('../../utils/role-panel.js');

const panelOption = (opt) =>
  opt.setName('panel').setDescription('パネルの名前').setRequired(true).setAutocomplete(true);

module.exports = {
  data: new SlashCommandBuilder()
    .setName('role-panel')
    .setDescription('ボタンやドロップダウンでロールを付け外しできるパネルを管理します')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((sub) =>
      sub
        .setName('create')
        .setDescription('パネルを新規作成します')
        .addStringOption((opt) => opt.setName('name').setDescription('パネルの名前（管理用）').setRequired(true).setMaxLength(32))
        .addStringOption((opt) =>
          opt
            .setName('style')
            .setDescription('パネルの形式')
            .setRequired(true)
            .addChoices(
              { name: 'ボタン式', value: 'button' },
              { name: 'ドロップダウン式', value: 'select' },
            ),
        )
        .addStringOption((opt) => opt.setName('title').setDescription('パネルに表示するタイトル（省略時は名前）').setMaxLength(100))
        .addStringOption((opt) => opt.setName('description').setDescription('パネルに表示する説明文').setMaxLength(500)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('add')
        .setDescription('パネルにロールを追加します')
        .addStringOption(panelOption)
        .addRoleOption((opt) => opt.setName('role').setDescription('付け外しできるようにするロール').setRequired(true))
        .addStringOption((opt) => opt.setName('label').setDescription('ボタンや選択肢に表示する文字（省略時はロール名）').setMaxLength(80))
        .addStringOption((opt) => opt.setName('emoji').setDescription('表示する絵文字（任意）').setMaxLength(100)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('remove-item')
        .setDescription('パネルからロールを外します')
        .addStringOption(panelOption)
        .addRoleOption((opt) => opt.setName('role').setDescription('外すロール').setRequired(true)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('send')
        .setDescription('パネルをチャンネルに投稿します（投稿済みなら内容を更新します）')
        .addStringOption(panelOption)
        .addChannelOption((opt) =>
          opt.setName('channel').setDescription('投稿先（省略時はこのチャンネル）').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
        ),
    )
    .addSubcommand((sub) => sub.setName('list').setDescription('このサーバーのパネル一覧を表示します'))
    .addSubcommand((sub) =>
      sub
        .setName('delete')
        .setDescription('パネルを削除します（投稿済みのメッセージも消します）')
        .addStringOption(panelOption),
    ),

  async autocomplete(interaction) {
    const focused = interaction.options.getFocused().toLowerCase();
    const choices = rolePanel
      .listPanels(interaction.guildId)
      .filter((p) => p.name.toLowerCase().includes(focused))
      .slice(0, 25)
      .map((p) => ({ name: `${p.name}（${p.style === 'button' ? 'ボタン式' : 'ドロップダウン式'}・${p.items.length}件）`, value: p.name }));
    await interaction.respond(choices);
  },

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const ephemeral = { flags: MessageFlags.Ephemeral };
    const fail = (content) => interaction.reply({ content, ...ephemeral });

    if (sub === 'list') {
      const panels = rolePanel.listPanels(interaction.guildId);
      if (!panels.length) {
        await fail('このサーバーにパネルはまだありません。`/role-panel create` で作れます。');
        return;
      }
      const lines = panels.map((p) => {
        const link = p.channelId && p.messageId ? `https://discord.com/channels/${p.guildId}/${p.channelId}/${p.messageId}` : '未送信';
        return `・**${p.name}**（${p.style === 'button' ? 'ボタン式' : 'ドロップダウン式'}・${p.items.length}件）: ${link}`;
      });
      await interaction.reply({ content: `このサーバーのパネル:\n${lines.join('\n')}`, ...ephemeral });
      return;
    }

    if (sub === 'create') {
      const name = interaction.options.getString('name', true).trim();
      try {
        const panel = rolePanel.createPanel({
          guildId: interaction.guildId,
          name,
          style: interaction.options.getString('style', true),
          title: interaction.options.getString('title'),
          description: interaction.options.getString('description'),
          createdBy: interaction.user.id,
        });
        await interaction.reply({
          content: `パネル「${panel.name}」を作成しました。\n次に \`/role-panel add\` でロールを追加して、\`/role-panel send\` で投稿してください。`,
          ...ephemeral,
        });
      } catch (error) {
        await fail(error.message);
      }
      return;
    }

    // 以降は panel 指定が必須
    const name = interaction.options.getString('panel', true);
    const panel = rolePanel.findPanelByName(interaction.guildId, name);
    if (!panel) {
      await fail(`パネル「${name}」が見つかりません。\`/role-panel list\` で確認してください。`);
      return;
    }

    if (sub === 'add') {
      const role = interaction.options.getRole('role', true);
      const problem = rolePanel.validateRole({ id: role.id, guildId: interaction.guildId, managed: role.managed, editable: role.editable });
      if (problem) {
        await fail(problem);
        return;
      }
      try {
        const updated = rolePanel.addItem(panel.panelId, {
          roleId: role.id,
          label: interaction.options.getString('label'),
          emoji: interaction.options.getString('emoji'),
        });
        await interaction.reply({
          content: `パネル「${panel.name}」に <@&${role.id}> を追加しました（現在${updated.items.length}件）。\n投稿済みのパネルは \`/role-panel send\` で更新してください。`,
          ...ephemeral,
        });
      } catch (error) {
        await fail(error.message);
      }
      return;
    }

    if (sub === 'remove-item') {
      const role = interaction.options.getRole('role', true);
      const removed = rolePanel.removeItem(panel.panelId, role.id);
      await interaction.reply({
        content: removed
          ? `パネル「${panel.name}」から <@&${role.id}> を外しました。投稿済みのパネルは \`/role-panel send\` で更新してください。`
          : 'そのロールはパネルに入っていません。',
        ...ephemeral,
      });
      return;
    }

    if (sub === 'send') {
      if (!panel.items.length) {
        await fail('パネルにロールが1件も入っていません。`/role-panel add` で追加してください。');
        return;
      }
      const roleName = (roleId) => interaction.guild.roles.cache.get(roleId)?.name ?? null;
      const payload = rolePanel.buildPanelPayload(panel, roleName);
      try {
        let message = null;
        if (panel.channelId && panel.messageId) {
          const oldChannel = await interaction.guild.channels.fetch(panel.channelId).catch(() => null);
          if (oldChannel?.isTextBased()) {
            message = await oldChannel.messages.fetch(panel.messageId).catch(() => null);
            if (message) await message.edit(payload);
          }
        }
        if (!message) {
          const target = interaction.options.getChannel('channel') ?? interaction.channel;
          message = await target.send(payload);
          rolePanel.setSent(panel.panelId, target.id, message.id);
          await interaction.reply({ content: `パネル「${panel.name}」を <#${target.id}> に投稿しました。`, ...ephemeral });
        } else {
          await interaction.reply({ content: `パネル「${panel.name}」の投稿を更新しました。`, ...ephemeral });
        }
      } catch (error) {
        console.error('[role-panel] 投稿に失敗しました:', error);
        await fail('パネルの投稿に失敗しました。Botに「メッセージを送信」権限があるか確認してください。');
      }
      return;
    }

    if (sub === 'delete') {
      const deleted = rolePanel.deletePanel(panel.panelId);
      if (deleted?.channelId && deleted?.messageId) {
        try {
          const ch = await interaction.guild.channels.fetch(deleted.channelId);
          const msg = await ch.messages.fetch(deleted.messageId);
          await msg.delete();
        } catch { /* 既に消えている場合は何もしない */ }
      }
      await interaction.reply({ content: `パネル「${panel.name}」を削除しました。`, ...ephemeral });
      return;
    }
  },
};
