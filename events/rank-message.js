const { Events, MessageType } = require('discord.js');
const rankStats = require('../utils/rank-stats.js');

// /rank の発言数カウントと発言 XP の付与。サーバー内の通常発言だけを対象にする
// （Bot の発言・DM・入室通知などのシステムメッセージは対象外。
//   スラッシュコマンドの実行自体はメッセージではないので元々数えられない）
// XP はクールダウン（60秒）付き。レベルが上がったらそのチャンネルでお知らせする
module.exports = {
    name: Events.MessageCreate,
    execute(message) {
        if (message.author.bot || !message.guild) return;
        if (message.type !== MessageType.Default && message.type !== MessageType.Reply) return;
        rankStats.recordMessage(message.guild.id, message.author.id);

        const result = rankStats.gainMessageXp(message.guild.id, message.author.id, {
            content: message.content
        });
        if (result.leveledUp) {
            message.channel
                .send(`🎉 <@${message.author.id}> が **レベル ${result.level}** に上がったよ！`)
                .catch(() => {});
        }
    },
};
