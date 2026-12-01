// audit-log.js
// Bot所有者専用コマンド「!auditlog <サーバーID> [遡る時間]」。
// 指定したサーバーの監査ログから、権限まわりの変更だけを抜き出して返す診断用コマンド。
// 「いつ・誰が・どのチャンネル／ロールの権限をどう変えたか」を、Bot経由で確認するために用意した。
// Botにそのサーバーで「監査ログを表示」権限が無い場合は、その旨を返す。
const { AuditLogEvent, PermissionsBitField, PermissionFlagsBits } = require('discord.js');
const { getOwnerId } = require('./installs.js');

const COMMAND = '!auditlog';
const DEFAULT_HOURS = 24;
const MAX_HOURS = 24 * 7;
const MAX_ENTRIES_SHOWN = 45;

// 権限まわりに絞った監査ログ種別
const TARGET_TYPES = [
    AuditLogEvent.ChannelUpdate,
    AuditLogEvent.ChannelOverwriteCreate,
    AuditLogEvent.ChannelOverwriteUpdate,
    AuditLogEvent.ChannelOverwriteDelete,
    AuditLogEvent.RoleCreate,
    AuditLogEvent.RoleUpdate,
    AuditLogEvent.RoleDelete,
    AuditLogEvent.MemberRoleUpdate,
];

const ACTION_LABELS = new Map([
    [AuditLogEvent.ChannelUpdate, 'チャンネル更新'],
    [AuditLogEvent.ChannelOverwriteCreate, '権限の上書きを追加'],
    [AuditLogEvent.ChannelOverwriteUpdate, '権限の上書きを変更'],
    [AuditLogEvent.ChannelOverwriteDelete, '権限の上書きを削除'],
    [AuditLogEvent.RoleCreate, 'ロール作成'],
    [AuditLogEvent.RoleUpdate, 'ロール更新'],
    [AuditLogEvent.RoleDelete, 'ロール削除'],
    [AuditLogEvent.MemberRoleUpdate, 'メンバーのロール変更'],
]);

const OVERWRITE_ACTIONS = new Set([
    AuditLogEvent.ChannelOverwriteCreate,
    AuditLogEvent.ChannelOverwriteUpdate,
    AuditLogEvent.ChannelOverwriteDelete,
]);

// よく見る権限だけ日本語にし、それ以外はDiscordのフラグ名のまま出す
const PERM_LABELS = {
    Administrator: '管理者',
    ViewChannel: 'チャンネル表示',
    SendMessages: 'メッセージ送信',
    SendMessagesInThreads: 'スレッドで送信',
    AddReactions: 'リアクション追加',
    ReadMessageHistory: '履歴閲覧',
    MentionEveryone: '全員メンション',
    ManageChannels: 'チャンネル管理',
    ManageRoles: 'ロール管理',
    ManageMessages: 'メッセージ管理',
    ViewAuditLog: '監査ログ表示',
    Connect: 'VC接続',
    Speak: 'VC発言',
    EmbedLinks: '埋め込みリンク',
    AttachFiles: 'ファイル添付',
    UseExternalEmojis: '外部絵文字',
    CreatePublicThreads: '公開スレッド作成',
    CreatePrivateThreads: '非公開スレッド作成',
};

/** 「!auditlog <サーバーID> [時間]」を分解する。形式が違えば null。 */
function parseAuditLogCommand(content) {
    if (typeof content !== 'string') return null;
    const m = content.trim().match(/^!auditlog\s+(\d{17,20})(?:\s+(\d{1,3}))?\s*$/);
    if (!m) return null;
    const hours = m[2] === undefined ? DEFAULT_HOURS : Number(m[2]);
    if (!Number.isInteger(hours) || hours < 1 || hours > MAX_HOURS) return null;
    return { guildId: m[1], hours };
}

/** 権限ビットフィールド（数値・文字列・bigint）を権限名の配列にする */
function decodePerms(value) {
    if (value === undefined || value === null) return [];
    try {
        return new PermissionsBitField(BigInt(value)).toArray()
            .map((name) => PERM_LABELS[name] ?? name);
    } catch {
        return [];
    }
}

/** JSTの「M/D HH:mm」表記 */
function formatJst(ts) {
    const d = new Date(ts + 9 * 60 * 60 * 1000);
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    const hh = String(d.getUTCHours()).padStart(2, '0');
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${hh}:${mm}`;
}

function sameList(a, b) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * 監査ログ1件の changes を、人間が読める行の配列にする。
 * resolve: { subjectName(id) -> 名前|null, botIds: Set<string>（Bot本人とBotロールと@everyone） }
 * 戻り値: { lines: string[], touchesBot: boolean }
 */
function summarizeChanges(entry, resolve) {
    const lines = [];
    let touchesBot = false;
    for (const change of entry.changes ?? []) {
        const nv = change.new;
        const ov = change.old;
        // 権限の上書き：new/old が { allow, deny } を持つオブジェクトで、key が対象のID
        if (nv && typeof nv === 'object' && ('allow' in nv || 'deny' in nv)
            || ov && typeof ov === 'object' && ('allow' in ov || 'deny' in ov)) {
            const subjectId = String(change.key);
            const name = resolve.subjectName(subjectId) ?? subjectId;
            if (resolve.botIds.has(subjectId)) touchesBot = true;
            const oldAllow = decodePerms(ov?.allow);
            const newAllow = decodePerms(nv?.allow);
            const oldDeny = decodePerms(ov?.deny);
            const newDeny = decodePerms(nv?.deny);
            const parts = [];
            if (!sameList(oldAllow, newAllow)) parts.push(`許可: [${oldAllow.join(', ') || 'なし'}] → [${newAllow.join(', ') || 'なし'}]`);
            if (!sameList(oldDeny, newDeny)) parts.push(`拒否: [${oldDeny.join(', ') || 'なし'}] → [${newDeny.join(', ') || 'なし'}]`);
            lines.push(`対象 ${name}: ${parts.length ? parts.join(' / ') : '許可・拒否に変化なし'}`);
            continue;
        }
        // ロールの権限ビットフィールド
        if (change.key === 'permissions') {
            const oldPerms = decodePerms(ov);
            const newPerms = decodePerms(nv);
            const added = newPerms.filter((p) => !oldPerms.includes(p));
            const removed = oldPerms.filter((p) => !newPerms.includes(p));
            const parts = [];
            if (added.length) parts.push(`追加: ${added.join(', ')}`);
            if (removed.length) parts.push(`削除: ${removed.join(', ')}`);
            lines.push(`権限 ${parts.length ? parts.join(' / ') : '変化なし'}`);
            continue;
        }
        // メンバーのロール付け外し（$add / $remove）
        if (change.key === '$add' || change.key === '$remove') {
            const roles = (Array.isArray(nv) ? nv : []).map((r) => r.name ?? r.id).join(', ');
            lines.push(change.key === '$add' ? `ロール追加: ${roles}` : `ロール削除: ${roles}`);
            continue;
        }
        // それ以外は key: old → new をそのまま（名前・色など）
        const fmt = (v) => (v === undefined ? 'なし' : String(v).slice(0, 60));
        lines.push(`${change.key}: ${fmt(ov)} → ${fmt(nv)}`);
    }
    return { lines, touchesBot };
}

/**
 * 監査ログ1件を表示用の形にする。
 * resolve: { subjectName(id), botIds }
 * 戻り値: { at, text, touchesBot }
 */
function formatEntry(entry, resolve) {
    const label = ACTION_LABELS.get(entry.action) ?? `監査ログ(${entry.action})`;
    const executor = entry.executor?.globalName ?? entry.executor?.username ?? entry.executorId ?? '不明';
    let target = '';
    if (OVERWRITE_ACTIONS.has(entry.action) || entry.action === AuditLogEvent.ChannelUpdate) {
        target = ` #${entry.target?.name ?? entry.targetId ?? '不明なチャンネル'}`;
    } else if (entry.action === AuditLogEvent.MemberRoleUpdate) {
        target = ` @${entry.target?.globalName ?? entry.target?.username ?? entry.targetId ?? '不明なユーザー'}`;
    } else {
        target = ` @${entry.target?.name ?? entry.targetId ?? '不明'}`;
    }
    const { lines, touchesBot } = summarizeChanges(entry, resolve);
    const head = `${touchesBot ? '★' : '-'} ${formatJst(entry.createdTimestamp)} ${executor}：${target} の${label}`;
    return { at: entry.createdTimestamp, text: [head, ...lines.map((l) => `　${l}`)].join('\n'), touchesBot };
}

/** 行単位で1900文字以内に分割 */
function splitLines(lines, limit = 1900) {
    const out = [];
    let cur = '';
    for (const line of lines) {
        if (cur.length + line.length + 1 > limit) {
            out.push(cur);
            cur = '';
        }
        cur += (cur ? '\n' : '') + line;
    }
    if (cur) out.push(cur);
    return out;
}

/** guild から名前解決と「Bot関係ID」の集合を作る */
function buildResolver(guild, client) {
    const botRole = [...guild.roles.cache.values()].find((r) => r.tags?.botId === client.user.id);
    const botIds = new Set([guild.id, client.user.id]);
    if (botRole) botIds.add(botRole.id);
    return {
        botIds,
        subjectName(id) {
            if (id === guild.id) return '@everyone';
            const role = guild.roles.cache.get(id);
            if (role) return `@${role.name}`;
            const member = guild.members.cache.get(id);
            if (member) return `@${member.user.globalName ?? member.user.username}`;
            if (id === client.user.id) return 'うゆゆ（Bot本人）';
            if (botRole && id === botRole.id) return `@${botRole.name}（Botのロール）`;
            return null;
        },
    };
}

/**
 * 指定サーバーの監査ログ（権限まわり）を sinceMs 以降で取得し、表示用テキストにする。
 * 戻り値: { ok: true, lines } | { ok: false, reason: 'no-permission' | 'fetch-failed' }
 */
async function fetchPermissionAudit(guild, sinceMs) {
    const me = guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
    if (me && !me.permissions.has(PermissionFlagsBits.ViewAuditLog)) {
        return { ok: false, reason: 'no-permission' };
    }
    const resolve = buildResolver(guild, guild.client);
    const views = [];
    try {
        for (const type of TARGET_TYPES) {
            const logs = await guild.fetchAuditLogs({ type, limit: 100 });
            for (const entry of logs.entries.values()) {
                if (entry.createdTimestamp < sinceMs) continue;
                views.push(formatEntry(entry, resolve));
            }
        }
    } catch (e) {
        if (e?.code === 50013) return { ok: false, reason: 'no-permission' };
        return { ok: false, reason: 'fetch-failed' };
    }
    views.sort((a, b) => a.at - b.at);
    return { ok: true, views };
}

/**
 * 「!auditlog」をBotの所有者が送ったときに、指定サーバーの監査ログ（権限まわり）を返す。
 * 所有者以外・コマンド以外のメッセージには何もしない。
 * @returns {Promise<boolean>} 処理した場合 true
 */
async function handleAuditLogCommand(message) {
    const content = message.content?.trim() ?? '';
    if (!content.startsWith(COMMAND)) return false;

    // 所有者以外には反応しない（通常のメッセージとして処理させる）
    if (message.author.id !== (await getOwnerId(message.client))) return false;

    const noMention = { allowedMentions: { parse: [], repliedUser: false } };
    const parsed = parseAuditLogCommand(content);
    if (!parsed) {
        await message.reply({ content: '使い方：`!auditlog <サーバーID> [遡る時間（既定24・最大168）]`', ...noMention });
        return true;
    }

    const client = message.client;
    const guild = client.guilds.cache.get(parsed.guildId)
        ?? (await client.guilds.fetch(parsed.guildId).catch(() => null));
    if (!guild) {
        await message.reply({ content: `サーバー（${parsed.guildId}）が見つからない。Botが入っていないサーバーは見れないよ。`, ...noMention });
        return true;
    }

    const sinceMs = Date.now() - parsed.hours * 60 * 60 * 1000;
    const result = await fetchPermissionAudit(guild, sinceMs);
    if (!result.ok) {
        const text = result.reason === 'no-permission'
            ? `「${guild.name}」では監査ログを表示する権限がBotに無いみたい。そのサーバーでは読めないよ。`
            : `「${guild.name}」の監査ログ取得に失敗したよ。時間をおいてもう一度試してみて。`;
        await message.reply({ content: text, ...noMention });
        return true;
    }

    const botCount = result.views.filter((v) => v.touchesBot).length;
    const header = `「${guild.name}」の監査ログ（権限まわり・直近${parsed.hours}時間）：${result.views.length}件（うちBot関係 ★ が${botCount}件）`;
    const shown = result.views.slice(0, MAX_ENTRIES_SHOWN);
    const lines = [header, ...shown.map((v) => v.text)];
    if (result.views.length > shown.length) lines.push(`…他${result.views.length - shown.length}件（古い順に表示しているので、必要なら時間を絞って再実行してね）`);
    if (result.views.length === 0) lines.push('この期間に権限まわりの変更は記録されてないよ。');

    const chunks = splitLines(lines);
    await message.reply({ content: chunks[0], ...noMention });
    for (const c of chunks.slice(1)) {
        await message.channel.send({ content: c, allowedMentions: { parse: [] } });
    }
    return true;
}

module.exports = {
    parseAuditLogCommand,
    decodePerms,
    formatJst,
    summarizeChanges,
    formatEntry,
    fetchPermissionAudit,
    handleAuditLogCommand,
};
