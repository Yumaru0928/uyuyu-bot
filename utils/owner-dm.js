// owner-dm.js
// Bot所有者専用コマンド「!dmowner <サーバーID> <本文>」。
// 指定したサーバー（Botが導入されているサーバー）の所有者に、BotからDMで本文をそのまま送る。
// 導入先サーバーの管理者へ、機能の使い方や設定のお願いを届けるための土台として用意した。
// 相手がこのDMに返信すると、通常のDMと同じく窓口（フォーラム「message」）へ転送される。
const { getOwnerId } = require('./installs.js');
const scheduled = require('./scheduled-owner-dm.js');

const COMMAND = '!dmowner';
const BROADCAST_COMMAND = '!dmall-at';
const MAX_DM_LENGTH = 2000;

// 「!dmowner <サーバーID> <本文>」を分解する。形式が違えば null。
function parseDmOwnerCommand(content) {
    if (typeof content !== 'string') return null;
    const m = content.trim().match(/^!dmowner\s+(\d{17,20})\s+([\s\S]+)$/);
    if (!m) return null;
    const body = m[2].trim();
    if (!body) return null;
    return { guildId: m[1], body };
}

/**
 * 「!dmowner」をBotの所有者が送ったときに、そのサーバーの所有者へDMを送る。
 * 所有者以外・コマンド以外のメッセージには何もしない。
 * @returns {Promise<boolean>} 処理した場合 true
 */
async function handleDmOwnerCommand(message) {
    const content = message.content?.trim() ?? '';
    if (!content.startsWith(COMMAND)) return false;

    // 所有者以外には反応しない（通常のメッセージとして処理させる）
    if (message.author.id !== (await getOwnerId(message.client))) return false;

    const noMention = { allowedMentions: { parse: [], repliedUser: false } };
    const parsed = parseDmOwnerCommand(content);
    if (!parsed) {
        await message.reply({ content: '使い方：`!dmowner <サーバーID> <送る本文>`', ...noMention });
        return true;
    }
    if (parsed.body.length > MAX_DM_LENGTH) {
        await message.reply({ content: `本文が長すぎるよ（${parsed.body.length}文字）。DMは${MAX_DM_LENGTH}文字まで。`, ...noMention });
        return true;
    }

    const client = message.client;
    const guild = client.guilds.cache.get(parsed.guildId)
        ?? (await client.guilds.fetch(parsed.guildId).catch(() => null));
    if (!guild) {
        await message.reply({ content: `サーバー（${parsed.guildId}）が見つからない。Botが入っていないサーバーには送れないよ。`, ...noMention });
        return true;
    }

    const owner = await client.users.fetch(guild.ownerId).catch(() => null);
    if (!owner) {
        await message.reply({ content: `「${guild.name}」の所有者が取得できなかった。`, ...noMention });
        return true;
    }

    try {
        await owner.send(parsed.body);
    } catch {
        await message.reply({ content: `「${guild.name}」の所有者（@${owner.username}）に送れなかった。DMが閉じられている可能性が高いよ。`, ...noMention });
        return true;
    }
    await message.reply({ content: `「${guild.name}」の所有者（@${owner.username}）にDMを送ったよ。返信はDM窓口に届く。`, ...noMention });
    return true;
}

/**
 * 「!dmall-at HH:MM 本文…」をBotの所有者が送ったときに、指定日時（JST）に
 * 全導入サーバーの所有者へ一斉DMするよう予約する（コマンドを打ったサーバーは除く）。
 * 所有者以外・コマンド以外のメッセージには何もしない。
 * @returns {Promise<boolean>} 処理した場合 true
 */
async function handleDmallAtCommand(message) {
    const content = message.content?.trim() ?? '';
    if (!content.startsWith(BROADCAST_COMMAND)) return false;

    // 所有者以外には反応しない（通常のメッセージとして処理させる）
    if (message.author.id !== (await getOwnerId(message.client))) return false;

    const noMention = { allowedMentions: { parse: [], repliedUser: false } };
    const parsed = scheduled.parseDmallAtCommand(content);
    if (!parsed || !parsed.ok) {
        const reason = parsed?.reason;
        const text = reason === 'past'
            ? 'その日時はもう過ぎてるよ。これから来る日時を指定してね。'
            : reason === 'too-long'
                ? `本文が長すぎるよ。DMは${MAX_DM_LENGTH}文字まで。`
                : '使い方：`!dmall-at HH:MM` または `!dmall-at YYYY-MM-DD HH:MM` の次の行から送る本文';
        await message.reply({ content: text, ...noMention });
        return true;
    }

    const targets = [...message.client.guilds.cache.values()]
        .filter((g) => g.id !== message.guildId);
    if (targets.length === 0) {
        await message.reply({ content: '送り先のサーバーが無いよ（このサーバー以外にBotが入っていない）。', ...noMention });
        return true;
    }

    scheduled.queueBroadcast({
        channelId: message.channelId,
        body: parsed.body,
        fireAt: parsed.fireAt,
        guildIds: targets.map((g) => g.id),
    });

    const jst = new Date(parsed.fireAt + 9 * 60 * 60 * 1000);
    const hh = String(jst.getUTCHours()).padStart(2, '0');
    const mm = String(jst.getUTCMinutes()).padStart(2, '0');
    const nowJst = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const isToday = jst.getUTCFullYear() === nowJst.getUTCFullYear()
        && jst.getUTCMonth() === nowJst.getUTCMonth()
        && jst.getUTCDate() === nowJst.getUTCDate();
    const when = isToday
        ? `今日の ${hh}:${mm}`
        : `${jst.getUTCFullYear()}年${jst.getUTCMonth() + 1}月${jst.getUTCDate()}日 ${hh}:${mm}`;
    const names = targets.map((g) => g.name).join('、');
    await message.reply({
        content: `${when} に、${targets.length}サーバー（${names}）の所有者へDMを送るよう予約したよ。結果はこのチャンネルに報告するね。`,
        ...noMention,
    });
    return true;
}

module.exports = { parseDmOwnerCommand, handleDmOwnerCommand, handleDmallAtCommand };
