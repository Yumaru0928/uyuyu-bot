'use strict';

// メッセージの右クリック（アプリ）→「スティッキーにする」
// 対象メッセージの本文を、そのチャンネルのスティッキーに設定する。

const {
  ContextMenuCommandBuilder,
  ApplicationCommandType,
  PermissionFlagsBits,
  MessageFlags,
  InteractionContextType,
  ChannelType,
} = require('discord.js');
const sticky = require('../../utils/sticky.js');

module.exports = {
  data: new ContextMenuCommandBuilder()
    .setName('スティッキーにする')
    .setType(ApplicationCommandType.Message)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .setContexts(InteractionContextType.Guild),

  async execute(interaction) {
    const channel = interaction.channel;
    if (!channel || (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement)) {
      await interaction.reply({ content: 'スティッキーはテキストチャンネルとアナウンスチャンネルでのみ使えます。', flags: MessageFlags.Ephemeral });
      return;
    }

    const target = interaction.targetMessage;
    const content = (target?.content ?? '').trim();
    if (!content) {
      await interaction.reply({
        content: 'そのメッセージには本文がないため、スティッキーにできません（画像だけのメッセージなど）。',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    sticky.setSticky(channel.id, {
      guildId: interaction.guildId,
      content: content.slice(0, sticky.MAX_CONTENT_LENGTH),
      updatedBy: interaction.user.id,
    });
    try {
      await sticky.sendSticky(channel);
      await interaction.reply({ content: 'そのメッセージをスティッキーに設定しました。', flags: MessageFlags.Ephemeral });
    } catch (error) {
      console.error('[sticky] 設定直後の投稿に失敗しました:', error);
      await interaction.reply({
        content: '設定は保存しましたが、投稿に失敗しました。Botに「メッセージを送信」「メッセージ履歴を見る」権限があるか確認してください。',
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};
