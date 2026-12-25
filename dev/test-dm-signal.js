// DM窓口の新着合図（utils/dm-signal.js）のテスト。 node dev/test-dm-signal.js
const assert = require('node:assert');
const { ChannelType } = require('discord.js');
const { shouldSignalDm, notifyDmSignal } = require('../utils/dm-signal.js');

const dm = (over = {}) => ({
    id: 'm1',
    guildId: null,
    author: { id: 'user1', bot: false },
    channel: { type: ChannelType.DM, recipient: { id: 'user1' } },
    ...over,
});

(async () => {
    // 判定
    assert.strictEqual(shouldSignalDm(dm(), 'owner1'), true, '通常のDMは対象');
    assert.strictEqual(shouldSignalDm(dm({ author: { id: 'owner1', bot: false } }), 'owner1'), false, '所有者は対象外');
    assert.strictEqual(shouldSignalDm(dm(), null), false, 'ownerIdがnullなら送らない（fail-closed）');
    assert.strictEqual(shouldSignalDm(dm(), undefined), false, 'ownerIdがundefinedなら送らない（fail-closed）');
    assert.strictEqual(shouldSignalDm(dm({ author: { id: 'bot1', bot: true } }), 'owner1'), false, 'Botは対象外');
    assert.strictEqual(
        shouldSignalDm(dm({ guildId: 'g1', channel: { type: ChannelType.GuildText } }), 'owner1'),
        false,
        'サーバー内は対象外',
    );
    assert.strictEqual(
        shouldSignalDm(dm({ channel: { type: ChannelType.GroupDM } }), 'owner1'),
        false,
        'グループDMは対象外',
    );
    assert.strictEqual(
        shouldSignalDm(dm({ channel: { recipient: { id: 'user1' } } }), 'owner1'),
        true,
        'type不明でもギルドなし＋相手ありなら対象',
    );
    assert.strictEqual(shouldSignalDm(null, 'owner1'), false, 'nullは対象外');

    // 送信：環境変数なしでは送らない
    delete process.env.DM_SIGNAL_NTFY_URL;
    let called = 0;
    const fakeFetch = async (url, opts) => {
        called += 1;
        fakeFetch.last = { url, opts };
        return { ok: true, status: 200 };
    };
    assert.strictEqual(await notifyDmSignal(dm(), 'thread1', fakeFetch), false, 'URL未設定なら送らない');
    assert.strictEqual(called, 0);

    // 送信：本文を含まないペイロードをPOSTする
    process.env.DM_SIGNAL_NTFY_URL = 'https://example.invalid/topic';
    assert.strictEqual(await notifyDmSignal(dm({ content: '秘密の本文' }), 'thread1', fakeFetch), true);
    assert.strictEqual(called, 1);
    const body = JSON.parse(fakeFetch.last.opts.body);
    assert.strictEqual(body.type, 'uyuyu-dm-signal');
    assert.strictEqual(body.userId, 'user1');
    assert.strictEqual(body.threadId, 'thread1');
    assert.ok(!fakeFetch.last.opts.body.includes('秘密の本文'), '本文を含めない');

    // 送信：失敗しても例外を投げない
    const failFetch = async () => { throw new Error('network down'); };
    assert.strictEqual(await notifyDmSignal(dm(), 'thread1', failFetch), false, '失敗時はfalse');
    const httpFail = async () => ({ ok: false, status: 500 });
    assert.strictEqual(await notifyDmSignal(dm(), 'thread1', httpFail), false, 'HTTPエラー時はfalse');

    console.log('dm-signal: OK');
})().catch((e) => { console.error(e); process.exit(1); });
