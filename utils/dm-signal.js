// DM窓口の新着合図（通知駆動化）。
// DMが転送フォーラムへ転送された直後に、ntfyへ「新着あり」の合図だけを送る。
// 合図を受けた側（Museのフック）がエージェントを起こして対応する。
// 本文は含めない。環境変数 DM_SIGNAL_NTFY_URL が未設定なら何もしない。
const { ChannelType } = require('discord.js');

/**
 * 合図を送るべきメッセージか判定する。
 * - DMチャンネルでの、人間の発言のみ
 * - Bot所有者本人の発言は対象外（巡回側でも無視している）
 * - 所有者が特定できない場合は、所有者本人のDMで合図が出ないよう送らない側に倒す
 */
function shouldSignalDm(message, ownerId) {
    if (!message || message.author?.bot) return false;
    if (!ownerId) return false;
    if (message.author?.id === ownerId) return false;
    const type = message.channel?.type;
    if (type !== undefined && type !== null) return type === ChannelType.DM;
    // Partial等でtypeが取れない場合は、ギルドなし＋DM相手がいることで判定
    return !message.guildId && Boolean(message.channel?.recipient);
}

/**
 * 合図をPOSTする。失敗しても転送処理に影響させない（ログのみ）。
 * @param {object} message 転送元のDMメッセージ
 * @param {string|null} threadId 転送先スレッドID
 * @param {Function} [fetchImpl] テスト用
 * @returns {Promise<boolean>} 送れたら true
 */
async function notifyDmSignal(message, threadId, fetchImpl = fetch) {
    const url = process.env.DM_SIGNAL_NTFY_URL;
    if (!url) return false;
    const payload = {
        type: 'uyuyu-dm-signal',
        userId: message.author?.id ?? null,
        threadId: threadId ?? null,
        messageId: message.id ?? null,
        at: new Date().toISOString(),
    };
    try {
        const res = await fetchImpl(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) {
            console.warn(`[DM合図] POST失敗: HTTP ${res.status}`);
            return false;
        }
        return true;
    } catch (error) {
        console.warn('[DM合図] POST失敗:', error?.message ?? error);
        return false;
    }
}

module.exports = { shouldSignalDm, notifyDmSignal };
