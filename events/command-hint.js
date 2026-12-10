const { Events } = require('discord.js');
const { NO_MENTIONS, createCooldown } = require('../utils/gemini.js');
const { detectPastedCommand, buildCommandHint } = require('../utils/command-hint.js');

// 同じ人には 30 秒に 1 回まで（貼り直しに何度も案内が並ばないように）
const isCoolingDown = createCooldown(30000);

module.exports = {
    name: Events.MessageCreate,
    async execute(message) {
        if (message.author.bot) return;

        const commandNames = new Set(message.client.commands?.keys() ?? []);
        const name = detectPastedCommand(message.content, commandNames);
        if (!name) return;

        if (isCoolingDown(message.author.id)) return;

        await message.reply({
            content: buildCommandHint(name),
            allowedMentions: NO_MENTIONS
        }).catch(() => { });
    }
};
