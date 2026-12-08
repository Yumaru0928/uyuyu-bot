const { Events } = require('discord.js');
const { greetGuild } = require('../utils/guild-greeting.js');

// Bot が新しいサーバーに参加したときの導入時あいさつ。
// 判定と投稿は utils/guild-greeting.js 側で行う（再起動時の GuildCreate では投稿しない）。
module.exports = {
  name: Events.GuildCreate,
  async execute(guild) {
    await greetGuild(guild);
  },
};
