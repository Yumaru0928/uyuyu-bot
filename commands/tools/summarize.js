const {
    SlashCommandBuilder,
    ApplicationIntegrationType,
    InteractionContextType,
    EmbedBuilder,
    MessageFlags
} = require("discord.js");
const {
    LOADING,
    NO_MENTIONS,
    CHAT_MODELS,
    getAI,
    describeError,
    withModelFallback
} = require("../../utils/gemini.js");
const {
    filterSummarizable,
    buildTranscript,
    buildSummaryPrompt,
    truncateForEmbed,
    EMBED_DESCRIPTION_LIMIT
} = require("../../utils/summarize-text.js");

// 要約対象がこの件数未満なら「溜まっていない」として要約しない
const MIN_MESSAGES = 10;

// 要約専用の指示（/chat のキャラクター口調ではなく、要約者として振る舞わせる）
const SUMMARY_SYSTEM_INSTRUCTION = `あなたは Discord の会話ログを要約するアシスタントです。
与えられた会話ログの内容だけを根拠に、指定された形式で、簡潔で正確な日本語の要約を作成してください。`;

module.exports = {
    data: new SlashCommandBuilder()
        .setName("summarize")
        .setDescription("このチャンネルの直近の会話を AI が要約します")
        .addIntegerOption(option =>
            option.setName("count")
                .setDescription("要約する直近のメッセージ件数（省略時は100件）")
                .setRequired(false)
                .addChoices(
                    { name: "50件", value: 50 },
                    { name: "100件", value: 100 }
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
        const limit = interaction.options.getInteger("count") ?? 100;

        // フォーラム等、メッセージ履歴を直接取れないチャンネルでは使えない
        if (!interaction.channel || typeof interaction.channel.messages?.fetch !== "function") {
            await interaction.reply({
                content: "⚠️ このチャンネルでは要約できません。",
                flags: MessageFlags.Ephemeral
            });
            return;
        }

        await interaction.deferReply();

        try {
            // fetch は新しい順で返るので、古い順に並べ替えてから正規化する
            const fetched = await interaction.channel.messages.fetch({ limit });
            const botId = interaction.client.user.id;
            const normalized = [...fetched.values()].reverse().map(message => ({
                authorName: message.member?.displayName || message.author.username,
                content: message.content,
                createdAt: message.createdTimestamp,
                ownBot: message.author.id === botId
            }));

            // Bot 自身の発言・本文なしの発言を除く（要約のトリガーであるこのコマンドの応答も Bot の発言として除外される）
            const targets = filterSummarizable(normalized);

            if (targets.length < MIN_MESSAGES) {
                // 「溜まっていない」旨は実行した本人にだけ伝える
                await interaction.deleteReply().catch(() => { });
                await interaction.followUp({
                    content: `要約できるメッセージが ${targets.length} 件しかないため、まだ要約するほど溜まっていません（${MIN_MESSAGES} 件以上で要約できます）。`,
                    flags: MessageFlags.Ephemeral
                });
                return;
            }

            const { text, used, dropped } = buildTranscript(targets);
            const prompt = buildSummaryPrompt(text, used);

            const response = await withModelFallback(
                CHAT_MODELS,
                model => getAI().models.generateContent({
                    model,
                    config: { systemInstruction: SUMMARY_SYSTEM_INSTRUCTION },
                    contents: prompt
                }),
                model => interaction.editReply({
                    content: `${LOADING} モデル ${model} がレート制限か混雑中のため、次のモデルに切り替えています...`,
                    allowedMentions: NO_MENTIONS
                }).catch(() => { }),
                "summarize"
            );

            const summary = (response.text || "").trim() || "要約を取得できませんでした。";

            const embed = new EmbedBuilder()
                .setTitle("📝 チャンネルの要約")
                .setDescription(truncateForEmbed(summary, EMBED_DESCRIPTION_LIMIT))
                .setColor("#0099ff")
                .setFooter({ text: `直近 ${used} 件のメッセージから要約${dropped > 0 ? `（古い ${dropped} 件は文字数の都合で省略）` : ""}` })
                .setTimestamp();

            await interaction.editReply({ embeds: [embed], allowedMentions: NO_MENTIONS });
        } catch (error) {
            console.error("[summarize] エラー:", error);
            try {
                await interaction.editReply({
                    content: `⚠️ ${describeError(error, "要約")}`,
                    allowedMentions: NO_MENTIONS
                });
            } catch (replyError) {
                console.error("[summarize] エラー応答の送信に失敗しました:", replyError.message);
            }
        }
    }
};
