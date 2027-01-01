const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');

// 荒らし・フリーズ防止の上限
const MAX_DICE = 10000;   // 一度に振れる個数
const MAX_SIDES = 10000; // サイコロの面数

module.exports = {
    data: new SlashCommandBuilder()
        .setName('dice')
        .setDescription('サイコロを振ります。')
        .addStringOption(option =>
            option.setName('dices')
                .setDescription(`振るサイコロの種類を指定します。例: 1d6, 2d10, 3d20（最大 ${MAX_DICE}d${MAX_SIDES}）`)
                .setRequired(true)
        ),
    async execute(interaction) {
        const dices = interaction.options.getString('dices').trim().toLowerCase();

        // 先に形式を検証する（検証前に個数を使ってループしない）
        const match = dices.match(/^(\d{1,5})d(\d{1,5})$/);
        if (!match) {
            await interaction.reply({
                content: '正しい形式でサイコロを指定してください。例: 1d6, 2d10, 3d20',
                flags: MessageFlags.Ephemeral
            });
            return;
        }

        const count = parseInt(match[1], 10);
        const sides = parseInt(match[2], 10);
        if (count < 1 || sides < 1 || count > MAX_DICE || sides > MAX_SIDES) {
            await interaction.reply({
                content: `サイコロは 1〜${MAX_DICE} 個、面数は 1〜${MAX_SIDES} までにしてください。`,
                flags: MessageFlags.Ephemeral
            });
            return;
        }

        // 表示分だけ保持し、合計は数えるだけ（個数が多くてもメモリを食わない）
        const shown = [];
        let shownLength = 0;
        let total = 0;
        for (let i = 0; i < count; i++) {
            const roll = Math.floor(Math.random() * sides) + 1;
            total += roll;
            if (shownLength < 950) {
                shown.push(roll);
                shownLength += String(roll).length + 2;
            }
        }
        let rolls = shown.join(', ');
        if (shown.length < count) rolls += ` …ほか ${count - shown.length} 個`;

        const embed = new EmbedBuilder()
            .setColor('#0099ff')
            .setTitle(`${count}d${sides}`)
            .addFields(
                { name: '結果', value: rolls, inline: true },
                { name: '合計', value: total.toString(), inline: true }
            );

        await interaction.reply({ embeds: [embed] });
    }
};
