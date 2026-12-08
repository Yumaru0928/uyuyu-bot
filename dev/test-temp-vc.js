'use strict';

// tempVC（utils/temp-vc.js）の検証。
// ・サーバー設定と所有記録の保存・取得・削除、壊れたデータの読み戻し（sanitize）
// ・参加時の判定（ロビー以外では何もしない／既に部屋があれば作り直さない）
// ・退出時の判定（0人で削除）
// ・既定名とオーナー判定

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.TEMP_VC_LOCAL_PATH = path.join(os.tmpdir(), `temp-vc-test-${process.pid}.json`);

const tv = require('../utils/temp-vc.js');

let passed = 0;
async function ok(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function main() {
  await ok('サーバー設定の保存・取得・解除', () => {
    assert.strictEqual(tv.getGuildConfig('g1'), null);
    tv.setGuildConfig('g1', { lobbyId: 'lobby1', categoryId: 'cat1' });
    assert.deepStrictEqual(tv.getGuildConfig('g1'), { lobbyId: 'lobby1', categoryId: 'cat1', counter: 0, names: [] });
    assert.strictEqual(tv.removeGuildConfig('g1'), true);
    assert.strictEqual(tv.getGuildConfig('g1'), null);
    assert.strictEqual(tv.removeGuildConfig('g1'), false);
  });

  await ok('所有記録の登録・所有者引き・変更・削除', () => {
    tv.recordTempChannel('ch1', { guildId: 'g1', ownerId: 'u1' });
    tv.recordTempChannel('ch2', { guildId: 'g1', ownerId: 'u2' });
    assert.strictEqual(tv.getTempChannel('ch1').ownerId, 'u1');
    assert.strictEqual(tv.findOwnedChannel('g1', 'u2'), 'ch2');
    assert.strictEqual(tv.findOwnedChannel('g1', 'nobody'), null);
    assert.strictEqual(tv.listTempChannels('g1').length, 2);
    assert.strictEqual(tv.setOwner('ch1', 'u9'), true);
    assert.strictEqual(tv.getTempChannel('ch1').ownerId, 'u9');
    assert.strictEqual(tv.setOwner('missing', 'u1'), false);
    assert.strictEqual(tv.forgetTempChannel('ch2'), true);
    assert.strictEqual(tv.getTempChannel('ch2'), null);
  });

  await ok('設定解除で所有記録も消える', () => {
    tv.setGuildConfig('g1', { lobbyId: 'lobby1', categoryId: 'cat1' });
    assert.strictEqual(tv.listTempChannels('g1').length, 1); // ch1 が残っている
    tv.removeGuildConfig('g1');
    assert.strictEqual(tv.listTempChannels('g1').length, 0);
  });

  await ok('壊れたデータは sanitize で整えられる', () => {
    const count = tv.importRecords({
      version: 1,
      guilds: {
        g1: { lobbyId: 'l1', categoryId: 'c1' },
        'bad-guild': { lobbyId: 42 },
      },
      channels: {
        ch1: { guildId: 'g1', ownerId: 'u1', createdAt: 5 },
        'bad-ch': { guildId: 'g1' },
      },
    });
    assert.strictEqual(count, 1);
    assert.ok(tv.getGuildConfig('g1'));
    assert.strictEqual(tv.getGuildConfig('bad-guild'), null);
    assert.strictEqual(tv.getTempChannel('bad-ch'), null);
    assert.throws(() => tv.importRecords({ guilds: {} }), /形式が正しくありません/);
    tv.forgetTempChannel('ch1');
    tv.removeGuildConfig('g1');
  });

  await ok('参加時の判定', () => {
    const config = { lobbyId: 'lobby1', categoryId: 'cat1' };
    assert.strictEqual(tv.decideJoinAction({ joinedChannelId: 'other', config, ownedChannelId: null }), 'none');
    assert.strictEqual(tv.decideJoinAction({ joinedChannelId: 'lobby1', config: null, ownedChannelId: null }), 'none');
    assert.strictEqual(tv.decideJoinAction({ joinedChannelId: 'lobby1', config, ownedChannelId: null }), 'create');
    assert.strictEqual(tv.decideJoinAction({ joinedChannelId: 'lobby1', config, ownedChannelId: 'ch1' }), 'move-existing');
  });

  await ok('退出時の判定', () => {
    assert.strictEqual(tv.decideLeaveAction({ leftChannelId: 'ch1', memberCountAfter: 0 }), 'delete');
    assert.strictEqual(tv.decideLeaveAction({ leftChannelId: 'ch1', memberCountAfter: 2 }), 'keep');
    assert.strictEqual(tv.decideLeaveAction({ leftChannelId: null, memberCountAfter: 0 }), 'keep');
  });

  await ok('既定名リストの追加・削除とローテーション', () => {
    tv.setGuildConfig('g-names', { lobbyId: 'l', categoryId: 'c' });
    assert.strictEqual(tv.addName('g-names', '雑談'), true);
    assert.strictEqual(tv.addName('g-names', 'ゲーム'), true);
    assert.strictEqual(tv.addName('g-names', '雑談'), false); // 重複は不可
    assert.deepStrictEqual(tv.getNames('g-names'), ['雑談', 'ゲーム']);
    assert.strictEqual(tv.nextChannelName('g-names'), '雑談');
    assert.strictEqual(tv.nextChannelName('g-names'), 'ゲーム');
    assert.strictEqual(tv.nextChannelName('g-names'), '雑談'); // 一巡したら戻る
    assert.strictEqual(tv.removeName('g-names', 'ゲーム'), true);
    assert.strictEqual(tv.removeName('g-names', 'ゲーム'), false);
    assert.strictEqual(tv.nextChannelName('g-names'), '雑談');
    tv.removeGuildConfig('g-names');
    assert.strictEqual(tv.addName('no-config', 'x'), false); // 未セットアップでは追加できない
  });

  await ok('既定名（サーバーごとの連番）とオーナー判定', () => {
    tv.setGuildConfig('g-name', { lobbyId: 'l', categoryId: 'c' });
    assert.strictEqual(tv.nextChannelName('g-name'), 'VC#1');
    assert.strictEqual(tv.nextChannelName('g-name'), 'VC#2');
    tv.setGuildConfig('g-name2', { lobbyId: 'l', categoryId: 'c' });
    assert.strictEqual(tv.nextChannelName('g-name2'), 'VC#1');
    assert.strictEqual(tv.nextChannelName('unknown-guild'), 'VC#1');
    tv.removeGuildConfig('g-name');
    tv.removeGuildConfig('g-name2');
    assert.strictEqual(tv.isOwner({ ownerId: 'u1' }, 'u1'), true);
    assert.strictEqual(tv.isOwner({ ownerId: 'u1' }, 'u2'), false);
    assert.strictEqual(tv.isOwner(null, 'u1'), false);
  });

  await tv.flush();
  fs.rmSync(process.env.TEMP_VC_LOCAL_PATH, { force: true });
  console.log(`test-temp-vc: ${passed}件すべて成功`);
}

main().catch((error) => {
  console.error('test-temp-vc: 失敗', error);
  process.exit(1);
});
