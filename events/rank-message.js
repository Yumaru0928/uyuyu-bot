const { Events, MessageType } = require('discord.js');
const rankStats = require('../utils/rank-stats.js');

// /rank の発言数カウント。サーバー内の通常発言だけを数える
// （Bot の発言・DM・入室通知などのシステムメッセージは対象外。
//   スラッシュコマンドの実行自体はメッセージではないので元々数えられない）
module.exports = {
    name: Events.MessageCreate,
    execute(message) {
        if (message.author.bot || !message.guild) return;
        if (message.type !== MessageType.Default && message.type !== MessageType.Reply) return;
        rankStats.recordMessage(message.guild.id, message.author.id);
    },
};
