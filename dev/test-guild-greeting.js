'use strict';

// 導入時あいさつ（utils/guild-greeting.js）の検証。
// ・参加直後のサーバーにだけ投稿する（再起動時の GuildCreate では投稿しない）
// ・投稿先はシステムチャンネルのみ。権限が無ければ送らない
// ・同じサーバーへは2回送らない。送信に失敗しても例外を投げない

const assert = require('node:assert');
const { PermissionFlagsBits } = require('discord.js');
const { JOIN_WINDOW_MS, shouldGreet, createGreetingEmbed, greetGuild } = require('../utils/guild-greeting.js');

let passed = 0;
function ok(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      console.log(`  ✓ ${name}`);
    });
}

const NOW = 1_800_000_000_000;

// 送信を記録する偽チャンネル。perms は has() を持つ偽権限
function fakeChannel(opts = {}) {
  return {
    id: 'c1',
    sent: [],
    permissionsFor: () => ({
      has: (flag) => {
        if (flag === PermissionFlagsBits.ViewChannel) return opts.view !== false;
        if (flag === PermissionFlagsBits.SendMessages) return opts.send !== false;
        return true;
      },
    }),
    async send(content) {
      if (opts.failSend) throw new Error('Missing Permissions');
      this.sent.push(content);
      return {};
    },
  };
}

function fakeGuild(id, joinedTimestamp, channel) {
  return {
    id,
    members: { me: { joinedTimestamp } },
    systemChannel: channel,
  };
}

(async () => {
  console.log('test-guild-greeting');

  await ok('shouldGreet は参加直後だけ true', () => {
    assert.strictEqual(shouldGreet(NOW, NOW), true);
    assert.strictEqual(shouldGreet(NOW - JOIN_WINDOW_MS, NOW), true);
    assert.strictEqual(shouldGreet(NOW - JOIN_WINDOW_MS - 1, NOW), false);
    assert.strictEqual(shouldGreet(NOW + 1000, NOW), false);
    assert.strictEqual(shouldGreet(null, NOW), false);
    assert.strictEqual(shouldGreet(undefined, NOW), false);
  });

  await ok('Embed にタイトルと DM の案内が入っている', () => {
    const data = createGreetingEmbed().data;
    assert.strictEqual(data.title, '導入ありがとうございます！');
    assert.ok(data.description.includes('DMについて'));
    assert.ok(data.description.includes('サポート窓口'));
    assert.ok(data.description.includes('https://uyuyu-bot.onrender.com/'));
  });

  await ok('参加直後のサーバーへシステムチャンネルに投稿する', async () => {
    const ch = fakeChannel();
    const guild = fakeGuild('g-fresh', NOW - 1000, ch);
    const sent = await greetGuild(guild, NOW);
    assert.strictEqual(sent, true);
    assert.strictEqual(ch.sent.length, 1);
    assert.ok(Array.isArray(ch.sent[0].embeds));
  });

  await ok('同じサーバーへは2回送らない', async () => {
    const ch = fakeChannel();
    const guild = fakeGuild('g-once', NOW - 1000, ch);
    assert.strictEqual(await greetGuild(guild, NOW), true);
    assert.strictEqual(await greetGuild(guild, NOW), false);
    assert.strictEqual(ch.sent.length, 1);
  });

  await ok('参加から時間が経ったサーバー（再起動時の発火）では送らない', async () => {
    const ch = fakeChannel();
    const guild = fakeGuild('g-old', NOW - JOIN_WINDOW_MS - 60_000, ch);
    assert.strictEqual(await greetGuild(guild, NOW), false);
    assert.deepStrictEqual(ch.sent, []);
  });

  await ok('システムチャンネルが無いサーバーでは送らない', async () => {
    const guild = fakeGuild('g-nochan', NOW - 1000, null);
    assert.strictEqual(await greetGuild(guild, NOW), false);
  });

  await ok('送信権限が無ければ送らない', async () => {
    const ch = fakeChannel({ send: false });
    const guild = fakeGuild('g-noperm', NOW - 1000, ch);
    assert.strictEqual(await greetGuild(guild, NOW), false);
    assert.deepStrictEqual(ch.sent, []);
  });

  await ok('送信に失敗しても例外を投げず、記録もしない（再試行できる）', async () => {
    const ch = fakeChannel({ failSend: true });
    const guild = fakeGuild('g-fail', NOW - 1000, ch);
    assert.strictEqual(await greetGuild(guild, NOW), false);
    ch.sent = [];
    // 次の機会に同じサーバーで送れること
    const ch2 = fakeChannel();
    guild.systemChannel = ch2;
    assert.strictEqual(await greetGuild(guild, NOW), true);
    assert.strictEqual(ch2.sent.length, 1);
  });

  await ok('guild が無ければ false', async () => {
    assert.strictEqual(await greetGuild(null, NOW), false);
  });

  console.log(`test-guild-greeting: ${passed} passed`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
