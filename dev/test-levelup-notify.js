'use strict';

// レベルアップ通知の送信先決定（utils/levelup-notify.js）の検証。
// ・設定済みチャンネルにだけ送る（未設定なら送らない）
// ・チャンネルがキャッシュに無ければ fetch で取りにいく
// ・チャンネルが見つからない／送信に失敗しても例外を投げない

const assert = require('node:assert');
const { levelUpChannelId, notifyLevelUp } = require('../utils/levelup-notify.js');

let passed = 0;
function ok(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      console.log(`  ✓ ${name}`);
    });
}

// 送信を記録する偽チャンネル
function fakeChannel(id, opts = {}) {
  return {
    id,
    sent: [],
    async send(content) {
      if (opts.failSend) throw new Error('Missing Permissions');
      this.sent.push(content);
      return {};
    },
  };
}

// 偽ギルド。channels は Map（id -> channel）で与える
function fakeGuild(id, channels, opts = {}) {
  const map = new Map(Object.entries(channels));
  return {
    id,
    channels: {
      cache: { get: (cid) => (opts.noCache ? undefined : map.get(cid)) },
      fetch: async (cid) => {
        const ch = map.get(cid);
        if (!ch) throw new Error('Unknown Channel');
        return ch;
      },
    },
  };
}

(async () => {
  console.log('test-levelup-notify');

  await ok('levelUpChannelId は設定値を返す', () => {
    const config = { g1: { levelUpChannel: 'c1' } };
    assert.strictEqual(levelUpChannelId(config, 'g1'), 'c1');
  });

  await ok('levelUpChannelId は未設定・不正な値で null を返す', () => {
    assert.strictEqual(levelUpChannelId({}, 'g1'), null);
    assert.strictEqual(levelUpChannelId({ g1: {} }, 'g1'), null);
    assert.strictEqual(levelUpChannelId({ g1: { levelUpChannel: '' } }, 'g1'), null);
    assert.strictEqual(levelUpChannelId({ g1: { levelUpChannel: 123 } }, 'g1'), null);
    assert.strictEqual(levelUpChannelId(null, 'g1'), null);
  });

  await ok('未設定のサーバーでは通知しない', async () => {
    const ch = fakeChannel('c1');
    const guild = fakeGuild('g1', { c1: ch });
    const sent = await notifyLevelUp(guild, 'u1', 5, {});
    assert.strictEqual(sent, false);
    assert.deepStrictEqual(ch.sent, []);
  });

  await ok('設定済みチャンネルにだけ通知する', async () => {
    const target = fakeChannel('c1');
    const other = fakeChannel('c2');
    const guild = fakeGuild('g1', { c1: target, c2: other });
    const sent = await notifyLevelUp(guild, 'u1', 5, { g1: { levelUpChannel: 'c1' } });
    assert.strictEqual(sent, true);
    assert.deepStrictEqual(target.sent, ['🎉 <@u1> が **レベル 5** に上がったよ！']);
    assert.deepStrictEqual(other.sent, []);
  });

  await ok('キャッシュに無ければ fetch で取りにいく', async () => {
    const target = fakeChannel('c1');
    const guild = fakeGuild('g1', { c1: target }, { noCache: true });
    const sent = await notifyLevelUp(guild, 'u2', 12, { g1: { levelUpChannel: 'c1' } });
    assert.strictEqual(sent, true);
    assert.strictEqual(target.sent.length, 1);
  });

  await ok('チャンネルが削除済みなら静かに諦める', async () => {
    const guild = fakeGuild('g1', {});
    const sent = await notifyLevelUp(guild, 'u1', 3, { g1: { levelUpChannel: 'gone' } });
    assert.strictEqual(sent, false);
  });

  await ok('送信に失敗しても例外を投げない', async () => {
    const ch = fakeChannel('c1', { failSend: true });
    const guild = fakeGuild('g1', { c1: ch });
    const sent = await notifyLevelUp(guild, 'u1', 3, { g1: { levelUpChannel: 'c1' } });
    assert.strictEqual(sent, true); // 送信は試みた（中身の失敗は握りつぶす）
  });

  console.log(`test-levelup-notify: ${passed} passed`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
