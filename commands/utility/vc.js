'use strict';

// /vc — 自分の一時VC（tempVC）のオーナー操作。
// 対象は「自分が今入っている、自分の部屋」。claim だけはオーナー不在の部屋が対象。

const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  MessageFlags,
  InteractionContextType,
} = require('discord.js');
const tempVc = require('../../utils/temp-vc.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('vc')
    .setDescription('自分の一時ボイスチャンネルを操作します')
    .setContexts(InteractionContextType.Guild)
    .addSubcommand((sub) =>
      sub
        .setName('rename')
        .setDescription('部屋の名前を変更します')
        .addStringOption((opt) => opt.setName('name').setDescription('新しい名前').setRequired(true).setMaxLength(100)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('limit')
        .setDescription('入室できる人数を設定します（0で無制限）')
        .addIntegerOption((opt) => opt.setName('count').setDescription('人数（0〜99）').setRequired(true).setMinValue(0).setMaxValue(99)),
    )
    .addSubcommand((sub) => sub.setName('lock').setDescription('部屋をロックします（@everyone が入室できなくなります）'))
    .addSubcommand((sub) => sub.setName('unlock').setDescription('部屋のロックを解除します'))
    .addSubcommand((sub) =>
      sub
        .setName('kick')
        .setDescription('指定したメンバーを部屋から切断します')
        .addUserOption((opt) => opt.setName('user').setDescription('切断するメンバー').setRequired(true)),
    )
    .addSubcommand((sub) =>
      sub
        .setName('transfer')
        .setDescription('部屋のオーナーを別のメンバーに譲ります')
        .addUserOption((opt) => opt.setName('user').setDescription('新しいオーナー（部屋にいる人）').setRequired(true)),
    )
    .addSubcommand((sub) => sub.setName('claim').setDescription('オーナーがいなくなった部屋のオーナーになります')),

  async execute(interaction) {
    const ephemeral = { flags: MessageFlags.Ephemeral };
    const fail = (content) => interaction.reply({ content, ...ephemeral });
    const sub = interaction.options.getSubcommand();

    const channel = interaction.member?.voice?.channel;
    if (!channel) {
      await fail('まず一時ボイスチャンネルに入ってください。');
      return;
    }
    const record = tempVc.getTempChannel(channel.id);
    if (!record) {
      await fail('今いるチャンネルは一時ボイスチャンネルではありません。');
      return;
    }

    if (sub === 'claim') {
      const ownerStillHere = channel.members.has(record.ownerId);
      if (ownerStillHere) {
        await fail('オーナーはまだ部屋にいます。');
        return;
      }
      if (record.ownerId === interaction.user.id) {
        await fail('あなたがオーナーです。');
        return;
      }
      tempVc.setOwner(channel.id, interaction.user.id);
      try {
        await channel.permissionOverwrites.delete(record.ownerId);
        await channel.permissionOverwrites.edit(interaction.user.id, {
          ViewChannel: true, Connect: true, ManageChannels: true, MoveMembers: true,
        });
      } catch { /* 権限の付け替えに失敗しても所有権は移っている */ }
      await interaction.reply({ content: 'この部屋のオーナーになりました。', ...ephemeral });
      return;
    }

    if (!tempVc.isOwner(record, interaction.user.id)) {
      await fail('この操作は部屋のオーナーだけが使えます。');
      return;
    }

    try {
      switch (sub) {
        case 'rename': {
          const name = interaction.options.getString('name', true);
          await channel.setName(name);
          await interaction.reply({ content: `部屋の名前を「${name}」に変更しました。`, ...ephemeral });
          return;
        }
        case 'limit': {
          const count = interaction.options.getInteger('count', true);
          await channel.setUserLimit(count);
          await interaction.reply({ content: count === 0 ? '人数制限を無制限にしました。' : `人数制限を${count}人にしました。`, ...ephemeral });
          return;
        }
        case 'lock': {
          await channel.permissionOverwrites.edit(interaction.guild.roles.everyone.id, { Connect: false });
          await interaction.reply({ content: '部屋をロックしました（招待した人以外は入れません）。', ...ephemeral });
          return;
        }
        case 'unlock': {
          await channel.permissionOverwrites.edit(interaction.guild.roles.everyone.id, { Connect: null });
          await interaction.reply({ content: '部屋のロックを解除しました。', ...ephemeral });
          return;
        }
        case 'kick': {
          const target = await interaction.guild.members.fetch(interaction.options.getUser('user', true).id).catch(() => null);
          if (!target || target.voice?.channelId !== channel.id) {
            await fail('そのメンバーはこの部屋にいません。');
            return;
          }
          if (target.id === interaction.user.id) {
            await fail('自分は切断できません。');
            return;
          }
          await target.voice.disconnect('tempVC: オーナーによる切断');
          await interaction.reply({ content: `${target.displayName} を部屋から切断しました。`, ...ephemeral });
          return;
        }
        case 'transfer': {
          const target = await interaction.guild.members.fetch(interaction.options.getUser('user', true).id).catch(() => null);
          if (!target || target.voice?.channelId !== channel.id) {
            await fail('そのメンバーはこの部屋にいません。');
            return;
          }
          if (target.user.bot) {
            await fail('Botには譲れません。');
            return;
          }
          tempVc.setOwner(channel.id, target.id);
          try {
            await channel.permissionOverwrites.delete(interaction.user.id);
            await channel.permissionOverwrites.edit(target.id, {
              ViewChannel: true, Connect: true, ManageChannels: true, MoveMembers: true,
            });
          } catch { /* 権限の付け替えに失敗しても所有権は移っている */ }
          await interaction.reply({ content: `部屋のオーナーを ${target.displayName} に譲りました。`, ...ephemeral });
          return;
        }
      }
    } catch (error) {
      console.error('[vc] 操作に失敗しました:', error);
      await fail('操作に失敗しました。時間をおいてもう一度試してください（名前変更は短時間に繰り返せない制限があります）。');
    }
  },
};
