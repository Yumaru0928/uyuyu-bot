const { SlashCommandBuilder, PermissionFlagsBits, MessageFlags, InteractionContextType } = require('discord.js');
const { updateChannelConfig, ensureGuildConfig } = require('../../utils/channel-config.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('disable-auto-react-server')
        .setDescription('このサーバー全体のAuto-Reactを無効化します')
        .setContexts(InteractionContextType.Guild) // サーバー内だけ
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),

    async execute(interaction) {
        const guildId = interaction.guildId;

        let alreadyDisabled = false;
        let channelsData;
        try {
            channelsData = updateChannelConfig(data => {
                const guildConfig = ensureGuildConfig(data, guildId);
                if (guildConfig.disableAutoReactAll) {
                    alreadyDisabled = true;
                } else {
                    guildConfig.disableAutoReactAll = true;
                }
            });
        } catch (error) {
            console.error('JSON保存エラー:', error);
            return await interaction.reply({
                content: 'データの保存処理中にエラーが発生しました。',
                flags: MessageFlags.Ephemeral
            });
        }

        if (alreadyDisabled) {
            return await interaction.reply({
                content: 'このサーバーのAuto-Reactは既に全体で無効化されています。',
                flags: MessageFlags.Ephemeral
            });
        }

        // ユーザーへ先に返信（GitHub通信に数秒かかるため）
        await interaction.reply({
            content: 'このサーバーのAuto-Reactを全体で無効化しました！（チャンネルごとの無効化設定はそのまま残ります）',
            flags: MessageFlags.Ephemeral
        });

        // GitHub APIへ自動コミット（dataブランチ対応 & [skip render] 追加）
        if (interaction.client.commitJsonToGitHub) {
            await interaction.client.commitJsonToGitHub(
                'config-channels.json',
                channelsData,
                `auto: disable auto-react for entire guild ${guildId} [skip render]`
            );
        }
    },
};
