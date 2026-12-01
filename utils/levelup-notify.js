// levelup-notify.js
// /rank のレベルアップ通知を、サーバーで設定されたチャンネルにだけ送る共通処理。
//
// ・送信先は config-channels.json の guildConfig.levelUpChannel
//   （/set-levelup-channel コマンド、またはダッシュボードで設定する）
// ・未設定のサーバーでは通知しない（発言したチャンネルなどへは送らない）
// ・チャンネルが削除済み・送信権限がないなどの場合は、静かに諦める
const { getChannelConfig } = require('./channel-config.js');

// 設定データからレベルアップ通知先のチャンネルIDを取り出す（未設定なら null）
function levelUpChannelId(config, guildId) {
    const guildConfig = config && typeof config === 'object' ? config[guildId] : null;
    const id = guildConfig && typeof guildConfig === 'object' ? guildConfig.levelUpChannel : null;
    return typeof id === 'string' && id ? id : null;
}

// レベルアップ通知を設定済みチャンネルへ送る。送れたら true、送らなかったら false。
// config はテスト用に差し替えられる（通常は channel-config から読み込む）
async function notifyLevelUp(guild, userId, level, config = getChannelConfig()) {
    if (!guild) return false;
    const channelId = levelUpChannelId(config, guild.id);
    if (!channelId) return false;

    let channel = guild.channels?.cache?.get(channelId) || null;
    if (!channel && typeof guild.channels?.fetch === 'function') {
        channel = await guild.channels.fetch(channelId).catch(() => null);
    }
    if (!channel || typeof channel.send !== 'function') return false;

    await channel.send(`🎉 <@${userId}> が **レベル ${level}** に上がったよ！`).catch(() => {});
    return true;
}

module.exports = { levelUpChannelId, notifyLevelUp };
