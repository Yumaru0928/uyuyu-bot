'use strict';

// スティッキーメッセージ（utils/sticky.js）の検証。
// ・設定の保存・取得・解除と、壊れたデータの読み戻し（sanitize）
// ・再投稿の判定（Bot自身・他Bot・Webhook・スティッキー自身では反応しない）
// ・クールダウン計算
// ・sendSticky が前回分を消してから送り直し、メッセージIDを記録すること

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.STICKY_LOCAL_PATH = path.join(os.tmpdir(), `sticky-test-${process.pid}.json`);

const sticky = require('../utils/sticky.js');

let passed = 0;
async function ok(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function main() {
  await ok('初期状態では未設定', () => {
    assert.strictEqual(sticky.getSticky('ch-1'), null);
  });

  await ok('設定→取得→ID記録→解除', () => {
    sticky.setSticky('ch-1', { guildId: 'g1', content: 'ルールは守ってね', updatedBy: 'u1' });
    const entry = sticky.getSticky('ch-1');
    assert.strictEqual(entry.content, 'ルールは守ってね');
    assert.strictEqual(entry.guildId, 'g1');
    assert.strictEqual(entry.lastMessageId, null);
    sticky.setLastMessageId('ch-1', 'm-100');
    assert.strictEqual(sticky.getSticky('ch-1').lastMessageId, 'm-100');
    assert.strictEqual(sticky.removeSticky('ch-1'), true);
    assert.strictEqual(sticky.getSticky('ch-1'), null);
    assert.strictEqual(sticky.removeSticky('ch-1'), false);
  });

  await ok('本文は最大長で切り詰められる', () => {
    sticky.setSticky('ch-2', { guildId: 'g1', content: 'あ'.repeat(3000) });
    assert.strictEqual(sticky.getSticky('ch-2').content.length, sticky.MAX_CONTENT_LENGTH);
    sticky.removeSticky('ch-2');
  });

  await ok('壊れたデータは sanitize で弾かれる', () => {
    const count = sticky.importRecords({
      version: 1,
      channels: {
        good: { guildId: 'g1', content: 'ok', lastMessageId: 'm1', updatedBy: 'u1', updatedAt: 123 },
        'no-content': { guildId: 'g1' },
        'empty-content': { guildId: 'g1', content: '' },
        junk: 'string',
      },
    });
    assert.strictEqual(count, 1);
    assert.strictEqual(sticky.getSticky('good').content, 'ok');
    assert.strictEqual(sticky.getSticky('no-content'), null);
    assert.throws(() => sticky.importRecords({ channels: [] }), /形式が正しくありません/);
    sticky.removeSticky('good');
  });

  await ok('shouldHandleMessage の判定', () => {
    const entry = { content: 'x', lastMessageId: 'm-9' };
    const base = { authorId: 'u1', authorIsBot: false, isWebhook: false, messageId: 'm-1', sticky: entry };
    assert.strictEqual(sticky.shouldHandleMessage(base), true);
    assert.strictEqual(sticky.shouldHandleMessage({ ...base, sticky: null }), false);
    assert.strictEqual(sticky.shouldHandleMessage({ ...base, authorIsBot: true }), false);
    assert.strictEqual(sticky.shouldHandleMessage({ ...base, isWebhook: true }), false);
    assert.strictEqual(sticky.shouldHandleMessage({ ...base, messageId: 'm-9' }), false);
  });

  await ok('クールダウン計算', () => {
    assert.strictEqual(sticky.repostWaitMs(10_000, 0), 0);
    assert.strictEqual(sticky.repostWaitMs(10_000, 9_000), sticky.COOLDOWN_MS - 1_000);
    assert.strictEqual(sticky.repostWaitMs(10_000, 1_000), 0);
  });

  await ok('sendSticky は前回分を消して送り直す', async () => {
    sticky.setSticky('ch-3', { guildId: 'g1', content: '常駐メッセージ', lastMessageId: 'old-1' });
    const deleted = [];
    const channel = {
      id: 'ch-3',
      messages: {
        async fetch(id) {
          return { id, async delete() { deleted.push(id); } };
        },
      },
      async send(payload) {
        return { id: 'new-1', ...payload };
      },
    };
    const sent = await sticky.sendSticky(channel);
    assert.strictEqual(sent.id, 'new-1');
    assert.deepStrictEqual(deleted, ['old-1']);
    assert.strictEqual(sticky.getSticky('ch-3').lastMessageId, 'new-1');
    sticky.removeSticky('ch-3');
  });

  await ok('sendSticky は前回メッセージが消えていても送れる', async () => {
    sticky.setSticky('ch-4', { guildId: 'g1', content: 'x', lastMessageId: 'gone' });
    const channel = {
      id: 'ch-4',
      messages: { async fetch() { throw new Error('Unknown Message'); } },
      async send() { return { id: 'new-2' }; },
    };
    const sent = await sticky.sendSticky(channel);
    assert.strictEqual(sent.id, 'new-2');
    sticky.removeSticky('ch-4');
  });

  await sticky.flush();
  fs.rmSync(process.env.STICKY_LOCAL_PATH, { force: true });
  console.log(`test-sticky: ${passed}件すべて成功`);
}

main().catch((error) => {
  console.error('test-sticky: 失敗', error);
  process.exit(1);
});
