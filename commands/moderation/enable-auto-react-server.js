const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, InteractionContextType } = require('discord.js');
const { updateChannelConfig } = require('../../utils/channel-config.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('enable-auto-react-server')
        .setDescription('このサーバー全体のAuto-React無効化を解除します')
        .setContexts(InteractionContextType.Guild) // サーバー内だけ
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),

    async execute(interaction) {
        const guildId = interaction.guildId;

        let wasDisabled = false;
        let channelsData;
        try {
            channelsData = updateChannelConfig(data => {
                if (data[guildId]?.disableAutoReactAll) {
                    wasDisabled = true;
                    delete data[guildId].disableAutoReactAll;
                }
            });
        } catch (error) {
            console.error('JSON保存エラー:', error);
            return await interaction.reply({
                content: 'データの保存処理中にエラーが発生しました。',
                flags: MessageFlags.Ephemeral
            });
        }

        // 全体で無効化されていなければ、すでに有効
        if (!wasDisabled) {
            return await interaction.reply({
                content: 'このサーバーのAuto-Reactは既に有効（全体では無効化されていません）です。',
                flags: MessageFlags.Ephemeral
            });
        }

        await interaction.reply({
            content: 'このサーバーのAuto-React全体無効化を解除しました！（チャンネルごとの無効化設定が再び効きます）',
            flags: MessageFlags.Ephemeral
        });

        // GitHub APIを使って自動コミット
        if (interaction.client.commitJsonToGitHub) {
            await interaction.client.commitJsonToGitHub(
                'config-channels.json',
                channelsData,
                `auto: enable auto-react for entire guild ${guildId} [skip render]`
            );
        }
    },
};
