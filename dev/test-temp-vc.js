'use strict';

// tempVC（utils/temp-vc.js）の検証。
// ・複数ロビー（セットアップ）の追加・ロビー引き・解除
// ・所有記録の保存・取得・削除（ロビー単位の所有引き）
// ・部屋名の決定（既定名そのまま、同名が稼働中なら連番）
// ・参加／退出の判定、壊れたデータの読み戻し（sanitize）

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
  await ok('複数ロビーの追加・ロビー引き・解除', () => {
    assert.deepStrictEqual(tv.listSetups('g1'), []);
    tv.addSetup('g1', { lobbyId: 'lobby1', categoryId: 'cat1', baseName: 'ゲーム部屋' });
    tv.addSetup('g1', { lobbyId: 'lobby2', categoryId: 'cat2', baseName: '雑談' });
    assert.strictEqual(tv.listSetups('g1').length, 2);
    assert.strictEqual(tv.findSetupByLobby('g1', 'lobby2').baseName, '雑談');
    assert.strictEqual(tv.findSetupByLobby('g1', 'unknown'), null);
    assert.strictEqual(tv.findSetupByLobby('other-guild', 'lobby1'), null);
    assert.strictEqual(tv.removeSetup('g1', 'lobby1'), true);
    assert.strictEqual(tv.listSetups('g1').length, 1);
    assert.strictEqual(tv.removeSetup('g1', 'lobby1'), false);
  });

  await ok('所有記録はロビー単位で引ける', () => {
    tv.recordTempChannel('ch1', { guildId: 'g1', setupId: 'lobby2', ownerId: 'u1' });
    tv.recordTempChannel('ch2', { guildId: 'g1', setupId: 'lobby-other', ownerId: 'u1' });
    // 同じ人でもロビーが違えば別の部屋として扱う
    assert.strictEqual(tv.findOwnedChannel('g1', 'lobby2', 'u1'), 'ch1');
    assert.strictEqual(tv.findOwnedChannel('g1', 'lobby-other', 'u1'), 'ch2');
    assert.strictEqual(tv.findOwnedChannel('g1', 'lobby2', 'nobody'), null);
    assert.strictEqual(tv.listTempChannels('g1', 'lobby2').length, 1);
    assert.strictEqual(tv.setOwner('ch1', 'u9'), true);
    assert.strictEqual(tv.getTempChannel('ch1').ownerId, 'u9');
    assert.strictEqual(tv.forgetTempChannel('ch2'), true);
    assert.strictEqual(tv.getTempChannel('ch2'), null);
  });

  await ok('ロビー解除で、そのロビーの所有記録だけ消える', () => {
    tv.recordTempChannel('ch3', { guildId: 'g1', setupId: 'lobby2', ownerId: 'u2' });
    assert.strictEqual(tv.listTempChannels('g1').length, 2); // ch1, ch3
    tv.removeSetup('g1', 'lobby2');
    assert.strictEqual(tv.listTempChannels('g1').length, 0);
    assert.deepStrictEqual(tv.listSetups('g1'), []);
  });

  await ok('壊れたデータは sanitize で整えられる', () => {
    const count = tv.importRecords({
      version: 1,
      guilds: {
        g1: {
          setups: [
            { setupId: 's1', lobbyId: 'l1', categoryId: 'c1', baseName: '部屋' },
            { lobbyId: 42 },
          ],
        },
        'bad-guild': { setups: 'nope' },
      },
      channels: {
        ch1: { guildId: 'g1', setupId: 's1', ownerId: 'u1', createdAt: 5 },
        'bad-ch': { guildId: 'g1' },
      },
    });
    assert.strictEqual(count, 1);
    assert.strictEqual(tv.listSetups('g1').length, 1);
    assert.deepStrictEqual(tv.listSetups('bad-guild'), []);
    assert.strictEqual(tv.getTempChannel('bad-ch'), null);
    assert.throws(() => tv.importRecords({ guilds: {} }), /形式が正しくありません/);
    tv.forgetTempChannel('ch1');
    tv.removeSetup('g1', 's1');
  });

  await ok('部屋名の決定（既定名、同名なら連番、空けば戻る）', () => {
    assert.strictEqual(tv.roomNameFor('ゲーム部屋', []), 'ゲーム部屋');
    assert.strictEqual(tv.roomNameFor('ゲーム部屋', ['ゲーム部屋']), 'ゲーム部屋#2');
    assert.strictEqual(tv.roomNameFor('ゲーム部屋', ['ゲーム部屋', 'ゲーム部屋#2']), 'ゲーム部屋#3');
    assert.strictEqual(tv.roomNameFor('ゲーム部屋', ['ゲーム部屋#2']), 'ゲーム部屋'); // 本家が空いていれば連番なし
    assert.strictEqual(tv.roomNameFor('', []), 'VC');
  });

  await ok('参加時の判定', () => {
    const setup = { setupId: 'lobby1', lobbyId: 'lobby1', categoryId: 'cat1', baseName: '部屋' };
    assert.strictEqual(tv.decideJoinAction({ joinedChannelId: 'other', setup, ownedChannelId: null }), 'none');
    assert.strictEqual(tv.decideJoinAction({ joinedChannelId: 'lobby1', setup: null, ownedChannelId: null }), 'none');
    assert.strictEqual(tv.decideJoinAction({ joinedChannelId: 'lobby1', setup, ownedChannelId: null }), 'create');
    assert.strictEqual(tv.decideJoinAction({ joinedChannelId: 'lobby1', setup, ownedChannelId: 'ch1' }), 'move-existing');
  });

  await ok('退出時の判定', () => {
    assert.strictEqual(tv.decideLeaveAction({ leftChannelId: 'ch1', memberCountAfter: 0 }), 'delete');
    assert.strictEqual(tv.decideLeaveAction({ leftChannelId: 'ch1', memberCountAfter: 2 }), 'keep');
    assert.strictEqual(tv.decideLeaveAction({ leftChannelId: null, memberCountAfter: 0 }), 'keep');
  });

  await ok('オーナー判定', () => {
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
