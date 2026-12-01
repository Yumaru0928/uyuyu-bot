#!/usr/bin/env node
'use strict';

// 所有者専用コマンド「!dmowner」（utils/owner-dm.js）のテスト。 node dev/test-owner-dm.js

const assert = require('node:assert');
const { parseDmOwnerCommand, handleDmOwnerCommand } = require('../utils/owner-dm.js');

// --- parseDmOwnerCommand ---
{
    assert.deepStrictEqual(
        parseDmOwnerCommand('!dmowner 1425786331661078600 こんにちは'),
        { guildId: '1425786331661078600', body: 'こんにちは' },
    );
    // 本文の改行は保持する
    assert.deepStrictEqual(
        parseDmOwnerCommand('!dmowner 1425786331661078600 1行目\n2行目'),
        { guildId: '1425786331661078600', body: '1行目\n2行目' },
    );
    assert.strictEqual(parseDmOwnerCommand('!dmowner'), null);
    assert.strictEqual(parseDmOwnerCommand('!dmowner 1425786331661078600'), null);
    assert.strictEqual(parseDmOwnerCommand('!dmowner abc 本文'), null);
    assert.strictEqual(parseDmOwnerCommand('!installs'), null);
    assert.strictEqual(parseDmOwnerCommand('普通のメッセージ'), null);
    assert.strictEqual(parseDmOwnerCommand(null), null);
}

// --- handleDmOwnerCommand（スタブ） ---
const OWNER_ID = 'owner-1';
const GUILD_ID = '1425786331661078600';

function makeClient({ dmFails = false } = {}) {
    const sent = [];
    const guild = { id: GUILD_ID, name: 'team Chinpans', ownerId: 'user-9' };
    const client = {
        application: { fetch: async () => ({ owner: { id: OWNER_ID } }) },
        guilds: {
            cache: new Map([[GUILD_ID, guild]]),
            fetch: async () => null,
        },
        users: {
            fetch: async (id) => {
                assert.strictEqual(id, 'user-9');
                return {
                    id, username: 'guildowner',
                    send: async (body) => {
                        if (dmFails) { const e = new Error('Cannot send messages to this user'); e.code = 50007; throw e; }
                        sent.push(body);
                    },
                };
            },
        },
    };
    return { client, sent };
}

function makeMessage(content, { authorId = OWNER_ID, client }) {
    const replies = [];
    const message = {
        content,
        author: { id: authorId },
        client,
        reply: async (opts) => { replies.push(opts.content); },
    };
    return { message, replies };
}

(async () => {
    // 所有者以外は無反応（false・返信なし）
    {
        const { client, sent } = makeClient();
        const { message, replies } = makeMessage(`!dmowner ${GUILD_ID} テスト`, { authorId: 'someone-else', client });
        assert.strictEqual(await handleDmOwnerCommand(message), false);
        assert.strictEqual(replies.length, 0);
        assert.strictEqual(sent.length, 0);
    }
    // コマンドでないメッセージは無反応
    {
        const { client } = makeClient();
        const { message } = makeMessage('こんにちは', { client });
        assert.strictEqual(await handleDmOwnerCommand(message), false);
    }
    // 形式が違うと使い方を返す
    {
        const { client } = makeClient();
        const { message, replies } = makeMessage('!dmowner', { client });
        assert.strictEqual(await handleDmOwnerCommand(message), true);
        assert.ok(replies[0].includes('使い方'));
    }
    // Botが入っていないサーバーには送れない
    {
        const { client } = makeClient();
        const { message, replies } = makeMessage('!dmowner 111111111111111111 本文', { client });
        assert.strictEqual(await handleDmOwnerCommand(message), true);
        assert.ok(replies[0].includes('見つからない'));
    }
    // 正常系：本文がそのままDMされる
    {
        const { client, sent } = makeClient();
        const { message, replies } = makeMessage(`!dmowner ${GUILD_ID} 自動リアクションの止め方です`, { client });
        assert.strictEqual(await handleDmOwnerCommand(message), true);
        assert.deepStrictEqual(sent, ['自動リアクションの止め方です']);
        assert.ok(replies[0].includes('team Chinpans'));
        assert.ok(replies[0].includes('送ったよ'));
    }
    // DMが閉じられていると、その旨を返す
    {
        const { client } = makeClient({ dmFails: true });
        const { message, replies } = makeMessage(`!dmowner ${GUILD_ID} 本文`, { client });
        assert.strictEqual(await handleDmOwnerCommand(message), true);
        assert.ok(replies[0].includes('送れなかった'));
    }
    // 長すぎる本文は送らない
    {
        const { client, sent } = makeClient();
        const { message, replies } = makeMessage(`!dmowner ${GUILD_ID} ${'あ'.repeat(2001)}`, { client });
        assert.strictEqual(await handleDmOwnerCommand(message), true);
        assert.strictEqual(sent.length, 0);
        assert.ok(replies[0].includes('長すぎる'));
    }

    console.log('test-owner-dm: all ok');
})().catch((e) => { console.error(e); process.exit(1); });
