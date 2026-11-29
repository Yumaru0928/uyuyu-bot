const {
    SlashCommandBuilder,
    ApplicationIntegrationType,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags
} = require("discord.js");
const core = require("../../utils/rank-core.js");
const rankStats = require("../../utils/rank-stats.js");
const activity = require("../../utils/activity-ring.js");

const TYPE_INFO = {
    messages: { title: "🏆 発言数ランキング", format: core.formatMessageCount },
    voice: { title: "🎙️ ボイス滞在時間ランキング", format: core.formatVoiceDuration }
};

module.exports = {
    data: new SlashCommandBuilder()
        .setName("rank")
        .setDescription("サーバー内の発言数・ボイス滞在時間ランキングを表示します")
        .addStringOption(option =>
            option.setName("type")
                .setDescription("ランキングの種類（省略時は発言数）")
                .setRequired(false)
                .addChoices(
                    { name: "発言数", value: "messages" },
                    { name: "ボイス時間", value: "voice" }
                )
        )
        .setIntegrationTypes([
            ApplicationIntegrationType.GuildInstall,
            ApplicationIntegrationType.UserInstall
        ])
        .setContexts([
            InteractionContextType.Guild
        ]),

    async execute(interaction) {
        const type = interaction.options.getString("type") ?? "messages";
        activity.record(`cmd:/rank ${type}`);

        if (!interaction.guildId) {
            await interaction.reply({
                content: "⚠️ サーバー内でのみ使えます。",
                flags: MessageFlags.Ephemeral
            });
            return;
        }

        const info = TYPE_INFO[type] ?? TYPE_INFO.messages;
        const { top, self } = rankStats.ranking(interaction.guildId, type, interaction.user.id);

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
};
