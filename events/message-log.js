const { Events, GatewayIntentBits, Partials } = require('discord.js');
// ※ パスやファイル名は実際のプロジェクトの構造に合わせて調整してください
const {
    shouldMirror,
    mirrorMessage,
    syncEdit,
    handleRaw,
    relayFromThread,
    syncRelayEdit,
    isRelayEcho,
} = require('../utils/webhooksend.js');
const { trackInteractionUser, handleInstallsCommand, getOwnerId } = require('../utils/installs.js');
const { shouldSignalDm, notifyDmSignal } = require('../utils/dm-signal.js');
const { handleDmOwnerCommand, handleDmallAtCommand } = require('../utils/owner-dm.js');
const { handleAuditLogCommand } = require('../utils/audit-log.js');

/** 非同期ハンドラのエラーをまとめてログ出力する */
const safe = (label, fn) => async (...args) => {
    try {
        await fn(...args);
    } catch (error) {
        console.error(`${label}に失敗しました:`, error);
    }
};

/**
 * 転送関連のイベント（新規・編集・削除・リアクション）をこの1ファイルにまとめて登録する。
 * Bot起動時に1回だけ実行される。
 */
module.exports = {
    name: Events.ClientReady,
    once: true,
    execute(client) {
        // 必要なIntentが足りないとイベントが届かないので、起動時に警告する
        const required = {
            GuildMessages: GatewayIntentBits.GuildMessages,
            MessageContent: GatewayIntentBits.MessageContent,
            GuildMessageReactions: GatewayIntentBits.GuildMessageReactions,
            DirectMessages: GatewayIntentBits.DirectMessages,
            DirectMessageReactions: GatewayIntentBits.DirectMessageReactions,
        };
        for (const [name, bit] of Object.entries(required)) {
            if (!client.options.intents.has(bit)) {
                console.warn(`[転送] Intent「${name}」が未設定です。関連する機能が動きません。`);
            }
        }

        // DMを受け取るにはPartials.Channelも必要
        if (!client.options.partials?.includes(Partials.Channel)) {
            console.warn('[転送] Partials「Channel」が未設定です。DMが動きません。');
        }

        // ユーザーインストールで使われたコマンドを記録（!installs の一覧用）
        client.on(
            Events.InteractionCreate,
            safe('インストール情報の記録', async (interaction) => trackInteractionUser(interaction)),
        );

        // 新規メッセージ（サーバー内・DM、人間・Bot）
        client.on(
            Events.MessageCreate,
            safe('メッセージの転送', async (message) => {
                if (await handleInstallsCommand(message)) return; // 所有者の「!installs」
                if (await handleDmOwnerCommand(message)) return;
    if (await handleDmallAtCommand(message)) return; // 所有者の「!dmowner」
                if (await handleAuditLogCommand(message)) return; // 所有者の「!auditlog」
                await relayFromThread(message);    // 転送先スレッドでの発言 → DM / 元チャンネルへの返信として送信
                if (isRelayEcho(message)) return;  // 中継したメッセージが再転送されるのを防ぐ
                if (!shouldMirror(message)) return;
                const mirrored = await mirrorMessage(message);
                // DM窓口の新着合図（通知駆動化）。転送できたDMだけ、本文なしで知らせる
                if (mirrored && shouldSignalDm(message, await getOwnerId(message.client).catch(() => null))) {
                    await notifyDmSignal(message, mirrored.threadId);
                }
            }),
        );

        // メッセージ編集
        client.on(
            Events.MessageUpdate,
            safe('編集の反映', async (_old, updated) => {
                const message = updated.partial ? await updated.fetch().catch(() => null) : updated;
                if (!message) return;
                if (await syncRelayEdit(message)) return; // 転送先スレッドでの編集 → DMへ反映
                if (!shouldMirror(message)) return;
                await syncEdit(message);
            }),
        );

        // 削除・リアクションは生イベントで受ける（キャッシュ/Partials設定に依存しない）
        client.on(
            Events.Raw,
            safe('削除・リアクションの反映', (packet) => handleRaw(client, packet)),
        );
    },
};