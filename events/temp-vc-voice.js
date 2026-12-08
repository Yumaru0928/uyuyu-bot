'use strict';

// tempVC の入退室イベント。
// ・ロビーVCへの参加で、その人の一時VCを作成して移動させる（既に持っていればそちらへ移動）
// ・一時VCが空になったら削除する
// ・Bot 再起動時は sweep() で、消えたチャンネルの記録掃除と空チャンネルの削除を行う

const { Events, ChannelType, PermissionFlagsBits } = require('discord.js');
const tempVc = require('../utils/temp-vc.js');

// 作成処理中の二重作成を防ぐ（メンバー単位）
const creating = new Set();

async function createRoom(guild, member, config) {
  const channel = await guild.channels.create({
    name: tempVc.defaultChannelName(member.displayName),
    type: ChannelType.GuildVoice,
    parent: config.categoryId,
    reason: 'tempVC: ロビー参加による自動作成',
  });
  // カテゴリの権限に同期してから、オーナーに管理権限を足す
  try { await channel.lockPermissions(); } catch { /* カテゴリが無い・権限不足ならそのまま */ }
  try {
    await channel.permissionOverwrites.edit(member.id, {
      ViewChannel: true,
      Connect: true,
      ManageChannels: true,
      MoveMembers: true,
    }, { reason: 'tempVC: オーナー権限' });
  } catch { /* 付けられなくても部屋自体は使える */ }
  tempVc.recordTempChannel(channel.id, { guildId: guild.id, ownerId: member.id });
  return channel;
}

async function handleJoin(newState, config) {
  const member = newState.member;
  if (!member) return;
  const ownedChannelId = tempVc.findOwnedChannel(newState.guild.id, member.id);
  const action = tempVc.decideJoinAction({ joinedChannelId: newState.channelId, config, ownedChannelId });
  if (action === 'none') return;

  if (action === 'move-existing') {
    const owned = newState.guild.channels.cache.get(ownedChannelId);
    if (owned && newState.channelId !== owned.id) {
      await member.voice.setChannel(owned).catch(() => {});
      return;
    }
    if (owned) return;
    tempVc.forgetTempChannel(ownedChannelId); // 実体が無い記録は捨てて作り直す
  }

  const key = `${newState.guild.id}:${member.id}`;
  if (creating.has(key)) return;
  creating.add(key);
  try {
    const room = await createRoom(newState.guild, member, config);
    // 作成中に本人がロビーから離れていたら、作った部屋は空なので掃除される側に任せる
    if (member.voice?.channelId === config.lobbyId) {
      await member.voice.setChannel(room).catch(() => {});
    }
  } catch (error) {
    console.error('[tempvc] 部屋の作成に失敗しました:', error.message);
  } finally {
    creating.delete(key);
  }
}

async function handleLeave(oldState) {
  const left = oldState.channel;
  if (!left) return;
  const record = tempVc.getTempChannel(left.id);
  if (!record) return;
  const action = tempVc.decideLeaveAction({ leftChannelId: left.id, memberCountAfter: left.members.size });
  if (action !== 'delete') return;
  try {
    await left.delete('tempVC: 全員退出のため自動削除');
  } catch { /* 既に消えている場合は何もしない */ }
  tempVc.forgetTempChannel(left.id);
}

/** 再起動時の掃除: 実体が無い記録を消し、空の一時VCを削除する */
async function sweep(client) {
  for (const record of tempVc.listTempChannels()) {
    try {
      const guild = client.guilds.cache.get(record.guildId);
      if (!guild) {
        tempVc.forgetTempChannel(record.channelId);
        continue;
      }
      const channel = await guild.channels.fetch(record.channelId).catch(() => null);
      if (!channel) {
        tempVc.forgetTempChannel(record.channelId);
        continue;
      }
      if (channel.members.size === 0) {
        await channel.delete('tempVC: 再起動時の掃除（空チャンネル）').catch(() => {});
        tempVc.forgetTempChannel(record.channelId);
      }
    } catch (error) {
      console.error('[tempvc] sweep で失敗しました:', error.message);
    }
  }
}

module.exports = {
  name: Events.VoiceStateUpdate,
  async execute(oldState, newState) {
    const member = newState.member || oldState.member;
    if (!member || member.user?.bot) return;
    const guild = newState.guild || oldState.guild;
    if (!guild) return;

    // 退出（移動の元側を含む）
    if (oldState.channelId && oldState.channelId !== newState.channelId) {
      await handleLeave(oldState).catch((error) => console.error('[tempvc] 退出処理で失敗しました:', error.message));
    }
    // ロビーへの参加
    if (newState.channelId) {
      const config = tempVc.getGuildConfig(guild.id);
      if (config && newState.channelId === config.lobbyId) {
        await handleJoin(newState, config);
      }
    }
  },
  sweep,
};
