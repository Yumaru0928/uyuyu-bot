const { Events } = require('discord.js');
const rankStats = require('../utils/rank-stats.js');
const { notifyLevelUp } = require('../utils/levelup-notify.js');

// /rank のボイス滞在時間カウント
// ・入室でセッション開始、退出で滞在秒数を累計する（開始時刻は rank-stats.json に保存され、
//   Bot の再起動をまたいでも退出時に合算できる。1セッションの加算上限は12時間）
// ・サーバーの AFK チャンネルの滞在は数えない
// ・ミュート / スピーカーミュートの状態でも滞在として数える（試作仕様）
// ・Bot 自身の入室は数えない
module.exports = {
    name: Events.VoiceStateUpdate,
    execute(oldState, newState) {
        const guild = newState.guild || oldState.guild;
        if (!guild) return;

        const userId = newState.id || oldState.id;
        if (!userId) return;
        const member = newState.member || oldState.member;
        if (member?.user?.bot) return;
        if (userId === newState.client.user.id) return; // Bot 自身（member が取れない場合の保険）

        const humansIn = (channel) =>
            channel ? channel.members.filter((m) => !m.user.bot).size : null;
        const fromChannel = oldState.channel ?? null;
        const toChannel = newState.channel ?? null;

        const result = rankStats.applyVoiceTransition({
            guildId: guild.id,
            userId,
            fromChannelId: oldState.channelId ?? null,
            toChannelId: newState.channelId ?? null,
            afkChannelId: guild.afkChannelId ?? null,
            now: Date.now(),
            humans: humansIn(toChannel),
        });

        // ボイス滞在でレベルが上がったら、設定されたレベルアップ通知チャンネルにだけお知らせする
        if (result.xp && result.xp.leveledUp) {
            notifyLevelUp(guild, userId, result.xp.level);
        }

        // 在室中セッションの「最大同時人数」を最新化する（ボイス XP の1人放置対策）
        if (fromChannel && fromChannel.id !== (toChannel && toChannel.id)) {
            rankStats.noteChannelPopulation(guild.id, fromChannel.id, humansIn(fromChannel));
        }
        if (toChannel) {
            rankStats.noteChannelPopulation(guild.id, toChannel.id, humansIn(toChannel));
        }
    },
};
