const {
    SlashCommandBuilder,
    ApplicationIntegrationType,
    InteractionContextType,
    EmbedBuilder,
    AttachmentBuilder,
    MessageFlags
} = require("discord.js");
const core = require("../../utils/rank-core.js");
const rankStats = require("../../utils/rank-stats.js");
const rankCard = require("../../utils/rank-card.js");
const activity = require("../../utils/activity-ring.js");

const TYPE_INFO = {
    messages: { title: "🏆 発言数ランキング", format: core.formatMessageCount },
    voice: { title: "🎙️ ボイス滞在時間ランキング", format: core.formatVoiceDuration },
    level: {
        title: "⭐ レベルランキング",
        format: (xp) => {
            const info = core.levelFromXp(xp);
            return `Lv.${info.level}（${core.formatMessageCount(xp).replace(" 件", "")} XP）`;
        }
    }
};

module.exports = {
    data: new SlashCommandBuilder()
        .setName("rank")
        .setDescription("ランクカードやサーバー内ランキングを表示します")
        .addStringOption(option =>
            option.setName("type")
                .setDescription("表示の種類（省略時はランクカード）")
                .setRequired(false)
                .addChoices(
                    { name: "ランクカード", value: "card" },
                    { name: "レベル", value: "level" },
                    { name: "発言数", value: "messages" },
                    { name: "ボイス時間", value: "voice" }
                )
        )
        .addUserOption(option =>
            option.setName("user")
                .setDescription("ランクカードを表示する相手（省略時は自分）")
                .setRequired(false)
        )
        .setIntegrationTypes([
            ApplicationIntegrationType.GuildInstall,
            ApplicationIntegrationType.UserInstall
        ])
        .setContexts([
            InteractionContextType.Guild
        ]),

    async execute(interaction) {
        const type = interaction.options.getString("type") ?? "card";
        activity.record(`cmd:/rank ${type}`);

        if (!interaction.guildId) {
            await interaction.reply({
                content: "⚠️ サーバー内でのみ使えます。",
                flags: MessageFlags.Ephemeral
            });
            return;
        }

        if (type === "card") {
            await replyCard(interaction);
            return;
        }
        await replyLeaderboard(interaction, type);
    }
};

async function replyCard(interaction) {
    const target = interaction.options.getUser("user") ?? interaction.user;
    const standing = rankStats.userStanding(interaction.guildId, target.id);

    const buffer = await rankCard.buildRankCard({
        username: target.displayName || target.username,
        avatarURL: target.displayAvatarURL({ extension: "png", size: 256 }),
        rank: standing.rank,
        level: standing.level,
        xpIntoLevel: standing.xpIntoLevel,
        xpNeeded: standing.xpNeeded,
        totalXp: standing.xp
    }).catch(() => null);

    if (buffer) {
        const attachment = new AttachmentBuilder(buffer, { name: "rank-card.png" });
        await interaction.reply({ files: [attachment] });
        return;
    }

    // 画像が作れない環境ではテキストで代替
    const rankText = standing.rank ? `#${standing.rank}` : "圏外";
    await interaction.reply({
        content: `⭐ **${target.displayName || target.username}** のランク\n順位: ${rankText} / レベル: ${standing.level}\nXP: ${standing.xpIntoLevel} / ${standing.xpNeeded}（合計 ${standing.xp} XP）`
    });
}

async function replyLeaderboard(interaction, type) {
    const info = TYPE_INFO[type] ?? TYPE_INFO.level;
    const rankType = type === "level" ? "xp" : type;
    const { top, self } = rankStats.ranking(interaction.guildId, rankType, interaction.user.id);

    const embed = new EmbedBuilder()
        .setTitle(info.title)
        .setColor("#0099ff")
        .setTimestamp()
        .setFooter({ text: "集計はこの機能の導入時点からです（過去分は含まれません）" });

    if (top.length === 0) {
        embed.setDescription("まだ集計データがありません。");
        await interaction.reply({ embeds: [embed] });
        return;
    }

    const lines = top.map((entry, i) => {
        const marker = entry.userId === interaction.user.id ? "（あなた）" : "";
        return `${i + 1}. <@${entry.userId}> — ${info.format(entry.value)}${marker}`;
    });
    if (self && self.rank > top.length) {
        // トップ圏外でも自分の順位は必ず出す
        lines.push("…", `${self.rank}. <@${interaction.user.id}> — ${info.format(self.value)}（あなた）`);
    }
    if (!self) {
        lines.push("", "あなたはまだ記録がありません。");
    }
    embed.setDescription(lines.join("\n"));
    await interaction.reply({ embeds: [embed] });
}
