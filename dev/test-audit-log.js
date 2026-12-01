#!/usr/bin/env node
'use strict';

// 所有者専用コマンド「!auditlog」（utils/audit-log.js）のテスト。 node dev/test-audit-log.js

const assert = require('node:assert');
const { AuditLogEvent } = require('discord.js');
const {
    parseAuditLogCommand,
    decodePerms,
    formatJst,
    formatEntry,
    handleAuditLogCommand,
} = require('../utils/audit-log.js');

const OWNER_ID = 'owner-1';
const BOT_ID = 'bot-1';
const GUILD_ID = '1425786331661078600';
const BOT_ROLE_ID = 'role-bot';

// --- parseAuditLogCommand ---
{
    assert.deepStrictEqual(parseAuditLogCommand('!auditlog 1425786331661078600'), { guildId: GUILD_ID, hours: 24 });
    assert.deepStrictEqual(parseAuditLogCommand('!auditlog 1425786331661078600 48'), { guildId: GUILD_ID, hours: 48 });
    assert.deepStrictEqual(parseAuditLogCommand('!auditlog 1425786331661078600 168'), { guildId: GUILD_ID, hours: 168 });
    assert.strictEqual(parseAuditLogCommand('!auditlog'), null);
    assert.strictEqual(parseAuditLogCommand('!auditlog abc'), null);
    assert.strictEqual(parseAuditLogCommand('!auditlog 1425786331661078600 0'), null);
    assert.strictEqual(parseAuditLogCommand('!auditlog 1425786331661078600 169'), null);
    assert.strictEqual(parseAuditLogCommand('!auditlog 1425786331661078600 48 extra'), null);
    assert.strictEqual(parseAuditLogCommand('!dmowner 1425786331661078600 本文'), null);
    assert.strictEqual(parseAuditLogCommand(null), null);
}

// --- decodePerms ---
{
    assert.deepStrictEqual(decodePerms(1024), ['チャンネル表示']);
    assert.deepStrictEqual(decodePerms(1024 | 2048), ['チャンネル表示', 'メッセージ送信']);
    assert.deepStrictEqual(decodePerms('1024'), ['チャンネル表示']);
    assert.deepStrictEqual(decodePerms(0), []);
    assert.deepStrictEqual(decodePerms(undefined), []);
    assert.deepStrictEqual(decodePerms(null), []);
}

// --- formatJst ---
{
    // 2026-12-01 13:05 JST = 2026-12-01 04:05 UTC
    assert.strictEqual(formatJst(Date.UTC(2026, 11, 1, 4, 5)), '12/1 13:05');
    assert.strictEqual(formatJst(Date.UTC(2026, 0, 2, 16, 0)), '1/3 01:00');
}

// --- formatEntry（上書き・ロール権限・ロール付け外し） ---
const resolve = {
    botIds: new Set([GUILD_ID, BOT_ID, BOT_ROLE_ID]),
    subjectName: (id) => ({ [GUILD_ID]: '@everyone', [BOT_ROLE_ID]: '@うゆゆ（Botのロール）', 'role-2': '@モデレーター' }[id] ?? null),
};
{
    // Botロールの「チャンネル表示」を許可→拒否に変えた上書き
    const entry = {
        action: AuditLogEvent.ChannelOverwriteUpdate,
        createdTimestamp: Date.UTC(2026, 11, 1, 4, 5),
        executor: { username: 'admin1', globalName: '管理者さん' },
        target: { name: '雑談1' },
        targetId: 'ch-1',
        changes: [{
            key: BOT_ROLE_ID,
            old: { allow: 1024, deny: 0, id: BOT_ROLE_ID, type: 0 },
            new: { allow: 0, deny: 1024, id: BOT_ROLE_ID, type: 0 },
        }],
    };
    const v = formatEntry(entry, resolve);
    assert.strictEqual(v.touchesBot, true);
    assert.ok(v.text.startsWith('★ 12/1 13:05 管理者さん： #雑談1 の権限の上書きを変更'), v.text);
    assert.ok(v.text.includes('対象 @うゆゆ（Botのロール）'), v.text);
    assert.ok(v.text.includes('許可: [チャンネル表示] → [なし]'), v.text);
    assert.ok(v.text.includes('拒否: [なし] → [チャンネル表示]'), v.text);

    // 他ロールの上書きは ★ が付かない
    const other = { ...entry, changes: [{ key: 'role-2', old: { allow: 0, deny: 0 }, new: { allow: 2048, deny: 0 } }] };
    const v2 = formatEntry(other, resolve);
    assert.strictEqual(v2.touchesBot, false);
    assert.ok(v2.text.startsWith('- '), v2.text);
    assert.ok(v2.text.includes('対象 @モデレーター: 許可: [なし] → [メッセージ送信]'), v2.text);

    // ロール自体の権限変更
    const roleEntry = {
        action: AuditLogEvent.RoleUpdate,
        createdTimestamp: Date.UTC(2026, 11, 1, 4, 5),
        executor: { username: 'admin1' },
        target: { name: 'モデレーター' },
        targetId: 'role-2',
        changes: [{ key: 'permissions', old: '1024', new: '3072' }],
    };
    const v3 = formatEntry(roleEntry, resolve);
    assert.ok(v3.text.includes('@モデレーター のロール更新'), v3.text);
    assert.ok(v3.text.includes('権限 追加: メッセージ送信'), v3.text);

    // メンバーへのロール追加
    const memberEntry = {
        action: AuditLogEvent.MemberRoleUpdate,
        createdTimestamp: Date.UTC(2026, 11, 1, 4, 5),
        executor: { username: 'admin1' },
        target: { username: 'someone', globalName: 'だれか' },
        targetId: 'user-1',
        changes: [{ key: '$add', new: [{ name: '新規ロール', id: 'role-9' }] }],
    };
    const v4 = formatEntry(memberEntry, resolve);
    assert.ok(v4.text.includes('@だれか のメンバーのロール変更'), v4.text);
    assert.ok(v4.text.includes('ロール追加: 新規ロール'), v4.text);
}

// --- handleAuditLogCommand（スタブ） ---
function makeGuild({ hasPerm = true, entries = [] } = {}) {
    const guild = {
        id: GUILD_ID,
        name: 'team Chinpans',
        client: null,
        members: {
            me: { permissions: { has: () => hasPerm } },
            cache: new Map(),
            fetchMe: async () => null,
        },
        roles: {
            cache: new Map([[BOT_ROLE_ID, { id: BOT_ROLE_ID, name: 'うゆゆ', tags: { botId: BOT_ID } }]]),
        },
        fetchAuditLogs: async ({ type }) => ({
            entries: new Map(entries.filter((e) => e.action === type).map((e, i) => [`${type}-${i}`, e])),
        }),
    };
    const client = {
        user: { id: BOT_ID },
        application: { fetch: async () => ({ owner: { id: OWNER_ID } }) },
        guilds: { cache: new Map([[GUILD_ID, guild]]), fetch: async () => null },
    };
    guild.client = client;
    return client;
}

function makeMessage(content, { authorId = OWNER_ID, client }) {
    const replies = [];
    const sent = [];
    const message = {
        content,
        author: { id: authorId },
        client,
        channel: { send: async (opts) => { sent.push(opts.content); } },
        reply: async (opts) => { replies.push(opts.content); },
    };
    return { message, replies, sent };
}

(async () => {
    // 所有者以外は無反応
    {
        const client = makeGuild();
        const { message, replies } = makeMessage(`!auditlog ${GUILD_ID}`, { authorId: 'someone-else', client });
        assert.strictEqual(await handleAuditLogCommand(message), false);
        assert.strictEqual(replies.length, 0);
    }
    // コマンドでないメッセージは無反応
    {
        const client = makeGuild();
        const { message } = makeMessage('こんにちは', { client });
        assert.strictEqual(await handleAuditLogCommand(message), false);
    }
    // 形式が違うと使い方を返す
    {
        const client = makeGuild();
        const { message, replies } = makeMessage('!auditlog', { client });
        assert.strictEqual(await handleAuditLogCommand(message), true);
        assert.ok(replies[0].includes('使い方'));
    }
    // Botが入っていないサーバーは見れない
    {
        const client = makeGuild();
        const { message, replies } = makeMessage('!auditlog 111111111111111111', { client });
        assert.strictEqual(await handleAuditLogCommand(message), true);
        assert.ok(replies[0].includes('見つからない'));
    }
    // 監査ログ権限が無いサーバー
    {
        const client = makeGuild({ hasPerm: false });
        const { message, replies } = makeMessage(`!auditlog ${GUILD_ID}`, { client });
        assert.strictEqual(await handleAuditLogCommand(message), true);
        assert.ok(replies[0].includes('権限が'), replies[0]);
    }
    // 正常系：Botロールの上書き変更が ★ 付きで返る
    {
        const entry = {
            action: AuditLogEvent.ChannelOverwriteUpdate,
            createdTimestamp: Date.now() - 60 * 1000,
            executor: { username: 'admin1', globalName: '管理者さん' },
            target: { name: '雑談1' },
            targetId: 'ch-1',
            changes: [{
                key: BOT_ROLE_ID,
                old: { allow: 1024, deny: 0, id: BOT_ROLE_ID, type: 0 },
                new: { allow: 0, deny: 1024, id: BOT_ROLE_ID, type: 0 },
            }],
        };
        const client = makeGuild({ entries: [entry] });
        const { message, replies } = makeMessage(`!auditlog ${GUILD_ID}`, { client });
        assert.strictEqual(await handleAuditLogCommand(message), true);
        assert.ok(replies[0].includes('team Chinpans'), replies[0]);
        assert.ok(replies[0].includes('1件'), replies[0]);
        assert.ok(replies[0].includes('★'), replies[0]);
        assert.ok(replies[0].includes('雑談1'), replies[0]);
    }
    // 変更が無い期間
    {
        const client = makeGuild({ entries: [] });
        const { message, replies } = makeMessage(`!auditlog ${GUILD_ID}`, { client });
        assert.strictEqual(await handleAuditLogCommand(message), true);
        assert.ok(replies[0].includes('0件'), replies[0]);
        assert.ok(replies[0].includes('記録されてない'), replies[0]);
    }

    console.log('test-audit-log: all ok');
})().catch((e) => { console.error(e); process.exit(1); });
