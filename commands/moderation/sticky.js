'use strict';

// /sticky — スティッキーメッセージ（指定メッセージを常にチャンネルの最下部に表示する機能）の設定。
// set: 実行したチャンネルに本文を設定し、すぐに投稿する
// remove: 設定を解除し、投稿済みのスティッキーも消す
// show: 現在の設定を確認する

const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
  InteractionContextType,
  ChannelType,
} = require('discord.js');
const sticky = require('../../utils/sticky.js');

function isStickyChannel(channel) {
  return channel && (channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement);
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('sticky')
    .setDescription('このチャンネルの最下部に、指定したメッセージを常に表示します（スティッキー）')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((sub) =>
      sub
        .setName('set')
        .setDescription('スティッキーメッセージを設定します（実行したチャンネルが対象）')
        .addStringOption((opt) =>
          opt.setName('content').setDescription('常に表示したいメッセージの本文').setRequired(true).setMaxLength(sticky.MAX_CONTENT_LENGTH),
        ),
    )
    .addSubcommand((sub) => sub.setName('remove').setDescription('スティッキーメッセージを解除します'))
    .addSubcommand((sub) => sub.setName('show').setDescription('現在のスティッキー設定を確認します')),

  async execute(interaction) {
    const channel = interaction.channel;
    if (!isStickyChannel(channel)) {
      await interaction.reply({ content: 'スティッキーはテキストチャンネルとアナウンスチャンネルでのみ使えます。', flags: MessageFlags.Ephemeral });
      return;
    }

    const sub = interaction.options.getSubcommand();

    if (sub === 'show') {
      const entry = sticky.getSticky(channel.id);
      if (!entry) {
        await interaction.reply({ content: 'このチャンネルにスティッキーは設定されていません。', flags: MessageFlags.Ephemeral });
      } else {
        await interaction.reply({
          content: `現在のスティッキー（${entry.content.length}文字）:\n>>> ${entry.content}`,
          flags: MessageFlags.Ephemeral,
        });
      }
      return;
    }

    if (sub === 'remove') {
      const entry = sticky.getSticky(channel.id);
      if (!entry) {
        await interaction.reply({ content: 'このチャンネルにスティッキーは設定されていません。', flags: MessageFlags.Ephemeral });
        return;
      }
      sticky.removeSticky(channel.id);
      if (entry.lastMessageId) {
        try {
          const old = await channel.messages.fetch(entry.lastMessageId);
          await old.delete();
        } catch { /* 既に消えている場合は何もしない */ }
      }
      await interaction.reply({ content: 'スティッキーを解除しました。', flags: MessageFlags.Ephemeral });
      return;
    }

    // set
    const content = interaction.options.getString('content', true);
    sticky.setSticky(channel.id, {
      guildId: interaction.guildId,
      content,
      updatedBy: interaction.user.id,
    });
    try {
      await sticky.sendSticky(channel);
      await interaction.reply({ content: 'スティッキーを設定しました。このチャンネルの最下部に常に表示されます。', flags: MessageFlags.Ephemeral });
    } catch (error) {
      console.error('[sticky] 設定直後の投稿に失敗しました:', error);
      await interaction.reply({
        content: '設定は保存しましたが、投稿に失敗しました。Botに「メッセージを送信」「メッセージ履歴を見る」権限があるか確認してください。',
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};
