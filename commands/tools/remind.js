const {
    SlashCommandBuilder,
    ApplicationIntegrationType,
    InteractionContextType,
    MessageFlags
} = require("discord.js");
const core = require("../../utils/remind-core.js");
const reminders = require("../../utils/reminders.js");
const activity = require("../../utils/activity-ring.js");

async function replyEphemeral(interaction, content) {
    await interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("remind")
        .setDescription("指定した時間後にこのチャンネルでお知らせします")
        .addSubcommand(subcommand =>
            subcommand.setName("set")
                .setDescription("リマインダーを登録します")
                .addStringOption(option =>
                    option.setName("content")
                        .setDescription("お知らせする内容")
                        .setRequired(true)
                        .setMaxLength(core.MAX_CONTENT_LENGTH)
                )
                .addIntegerOption(option =>
                    option.setName("amount")
                        .setDescription("何分・何時間・何日後に知らせるか（数値）")
                        .setRequired(true)
                        .setMinValue(1)
                        .setMaxValue(30 * 24 * 60)
                )
                .addStringOption(option =>
                    option.setName("unit")
                        .setDescription("単位")
                        .setRequired(true)
                        .addChoices(
                            { name: "分", value: "minutes" },
                            { name: "時間", value: "hours" },
                            { name: "日", value: "days" }
                        )
                )
        )
        .addSubcommand(subcommand =>
            subcommand.setName("list")
                .setDescription("自分の未発火リマインダーを表示します")
        )
        .addSubcommand(subcommand =>
            subcommand.setName("cancel")
                .setDescription("自分のリマインダーを取り消します")
                .addIntegerOption(option =>
                    option.setName("number")
                        .setDescription("/remind list で表示される番号")
                        .setRequired(true)
                        .setMinValue(1)
                )
        )
        .setIntegrationTypes([
            ApplicationIntegrationType.GuildInstall,
            ApplicationIntegrationType.UserInstall
        ])
        .setContexts([
            InteractionContextType.Guild,
            InteractionContextType.BotDM,
            InteractionContextType.PrivateChannel
        ]),

    async execute(interaction) {
        const subcommand = interaction.options.getSubcommand();
        activity.record(`cmd:/remind ${subcommand}`);

        try {
            if (subcommand === "set") {
                const content = interaction.options.getString("content").trim();
                const amount = interaction.options.getInteger("amount");
                const unit = interaction.options.getString("unit");

                if (!content) {
                    await replyEphemeral(interaction, "⚠️ 内容が空です。");
                    return;
                }

                const computed = core.computeFireAt(Date.now(), amount, unit);
                if (!computed.ok) {
                    await replyEphemeral(interaction, `⚠️ ${computed.reason}`);
                    return;
                }

                const result = reminders.registerReminder({
                    userId: interaction.user.id,
                    channelId: interaction.channelId,
                    guildId: interaction.guildId ?? null,
                    content,
                    fireAt: computed.fireAt
                });
                if (!result.ok) {
                    await replyEphemeral(interaction, `⚠️ 未発火のリマインダーが上限（${core.MAX_PER_USER}件）に達しています。/remind list で確認して、不要なものを /remind cancel で消してください。`);
                    return;
                }

                await replyEphemeral(interaction, `⏰ ${core.formatJst(computed.fireAt)} に、このチャンネルでお知らせします。\n内容: ${content}`);
                return;
            }

            if (subcommand === "list") {
                const mine = reminders.listReminders(interaction.user.id);
                if (mine.length === 0) {
                    await replyEphemeral(interaction, "未発火のリマインダーはありません。");
                    return;
                }
                const lines = mine.map((r, i) => `${i + 1}. ${core.formatJst(r.fireAt)} — ${r.content}`);
                await replyEphemeral(interaction, `⏰ あなたのリマインダー（${mine.length}件）\n${lines.join("\n")}`);
                return;
            }

            if (subcommand === "cancel") {
                const number = interaction.options.getInteger("number");
                const removed = reminders.cancelReminder(interaction.user.id, number);
                if (!removed) {
                    await replyEphemeral(interaction, `⚠️ ${number} 番のリマインダーはありません。/remind list で番号を確認してください。`);
                    return;
                }
                await replyEphemeral(interaction, `🗑️ 取り消しました: ${core.formatJst(removed.fireAt)} — ${removed.content}`);
                return;
            }
        } catch (error) {
            console.error("[remind] エラー:", error);
            try {
                await replyEphemeral(interaction, "⚠️ リマインダーの処理中にエラーが発生しました。");
            } catch (replyError) {
                console.error("[remind] エラー応答の送信に失敗しました:", replyError.message);
            }
        }
    }
};
