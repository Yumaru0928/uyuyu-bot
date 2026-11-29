const { Events } = require('discord.js');
const rankStats = require('../utils/rank-stats.js');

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

        rankStats.applyVoiceTransition({
            guildId: guild.id,
            userId,
            fromChannelId: oldState.channelId ?? null,
            toChannelId: newState.channelId ?? null,
            afkChannelId: guild.afkChannelId ?? null,
            now: Date.now(),
        });
    },
};
