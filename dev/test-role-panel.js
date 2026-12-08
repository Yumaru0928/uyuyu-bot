'use strict';

// ロールパネル（utils/role-panel.js）の検証。
// ・パネルの作成・項目の追加/削除・削除と、壊れたデータの読み戻し（sanitize）
// ・ロールの検証（@everyone・管理ロール・階層）
// ・customId の生成と分解
// ・コンポーネント生成（ボタン式は5件ごとに段、ドロップダウン式は1つのセレクト）
// ・付け外しの向きと toggleRole の動作

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.ROLE_PANEL_LOCAL_PATH = path.join(os.tmpdir(), `role-panel-test-${process.pid}.json`);

const rp = require('../utils/role-panel.js');

let passed = 0;
async function ok(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function main() {
  await ok('パネルの作成と名前引き・一覧', () => {
    const panel = rp.createPanel({ guildId: 'g1', name: '趣味ロール', style: 'button', createdBy: 'u1' });
    assert.ok(panel.panelId);
    assert.strictEqual(panel.title, '趣味ロール'); // title 省略時は名前
    assert.strictEqual(rp.findPanelByName('g1', '趣味ロール').panelId, panel.panelId);
    assert.strictEqual(rp.findPanelByName('g2', '趣味ロール'), null);
    assert.strictEqual(rp.listPanels('g1').length, 1);
    assert.throws(() => rp.createPanel({ guildId: 'g1', name: '趣味ロール', style: 'select' }), /既にあります/);
  });

  await ok('項目の追加・重複チェック・削除', () => {
    const panel = rp.findPanelByName('g1', '趣味ロール');
    rp.addItem(panel.panelId, { roleId: 'r1', label: 'ゲーム好き' });
    rp.addItem(panel.panelId, { roleId: 'r2' });
    assert.strictEqual(rp.getPanel(panel.panelId).items.length, 2);
    assert.throws(() => rp.addItem(panel.panelId, { roleId: 'r1' }), /既にパネルに入っています/);
    assert.strictEqual(rp.removeItem(panel.panelId, 'r2'), true);
    assert.strictEqual(rp.removeItem(panel.panelId, 'r2'), false);
    assert.strictEqual(rp.getPanel(panel.panelId).items.length, 1);
  });

  await ok('送信先の記録とパネル削除', () => {
    const panel = rp.findPanelByName('g1', '趣味ロール');
    rp.setSent(panel.panelId, 'ch1', 'msg1');
    assert.strictEqual(rp.getPanel(panel.panelId).messageId, 'msg1');
    const deleted = rp.deletePanel(panel.panelId);
    assert.strictEqual(deleted.name, '趣味ロール');
    assert.strictEqual(rp.getPanel(panel.panelId), null);
  });

  await ok('壊れたデータは sanitize で整えられる', () => {
    const count = rp.importRecords({
      version: 1,
      panels: {
        ok1: { guildId: 'g1', name: 'A', style: 'select', items: [{ roleId: 'r1' }, { roleId: 123 }, 'junk'] },
        'bad-style': { guildId: 'g1', name: 'B', style: 'weird', items: [] },
        'no-name': { guildId: 'g1', style: 'button', items: [] },
      },
    });
    assert.strictEqual(count, 1);
    assert.strictEqual(rp.getPanel('ok1').items.length, 1);
    assert.throws(() => rp.importRecords({ panels: [] }), /形式が正しくありません/);
    rp.deletePanel('ok1');
  });

  await ok('validateRole の検証', () => {
    const base = { id: 'r1', guildId: 'g1', managed: false, editable: true };
    assert.strictEqual(rp.validateRole(base), null);
    assert.match(rp.validateRole(null), /見つかりません/);
    assert.match(rp.validateRole({ ...base, id: 'g1' }), /everyone/);
    assert.match(rp.validateRole({ ...base, managed: true }), /管理している/);
    assert.match(rp.validateRole({ ...base, editable: false }), /Bot のロールより上/);
  });

  await ok('customId の生成と分解', () => {
    assert.strictEqual(rp.isRolePanelInteraction('rolepanel:b:abcd:r1'), true);
    assert.strictEqual(rp.isRolePanelInteraction('challenge:accept:x'), false);
    assert.deepStrictEqual(rp.parseButtonCustomId(rp.buttonCustomId('abcd', 'r1')), { panelId: 'abcd', roleId: 'r1' });
    assert.deepStrictEqual(rp.parseSelectCustomId(rp.selectCustomId('abcd')), { panelId: 'abcd' });
    assert.strictEqual(rp.parseButtonCustomId('rolepanel:s:abcd'), null);
    assert.strictEqual(rp.parseSelectCustomId('rolepanel:b:abcd:r1'), null);
  });

  await ok('ボタン式は5件ごとに段になる', () => {
    const panel = rp.createPanel({ guildId: 'g9', name: 'P', style: 'button' });
    for (let i = 1; i <= 7; i++) rp.addItem(panel.panelId, { roleId: `r${i}` });
    const payload = rp.buildPanelPayload(rp.getPanel(panel.panelId), (id) => `ロール${id}`);
    assert.strictEqual(payload.components.length, 2); // 5件 + 2件
    assert.strictEqual(payload.embeds.length, 1);
    rp.deletePanel(panel.panelId);
  });

  await ok('ドロップダウン式はセレクト1つで選択肢が項目数ぶん', () => {
    const panel = rp.createPanel({ guildId: 'g9', name: 'Q', style: 'select' });
    rp.addItem(panel.panelId, { roleId: 'r1', label: '一つ目', emoji: '🎮' });
    rp.addItem(panel.panelId, { roleId: 'r2' });
    const payload = rp.buildPanelPayload(rp.getPanel(panel.panelId), () => null);
    assert.strictEqual(payload.components.length, 1);
    const menu = payload.components[0].components[0];
    assert.strictEqual(menu.options.length, 2);
    assert.strictEqual(menu.options[0].data.label, '一つ目');
    rp.deletePanel(panel.panelId);
  });

  await ok('toggleAction と toggleRole', async () => {
    assert.strictEqual(rp.toggleAction(true), 'remove');
    assert.strictEqual(rp.toggleAction(false), 'add');
    const added = [];
    const removed = [];
    const member = {
      roles: {
        cache: new Map([['r1', {}]]),
        has(id) { return this.cache.has(id); },
        async add(id) { added.push(id); },
        async remove(id) { removed.push(id); },
      },
    };
    // discord.js の member.roles.cache は has を持つ Collection なので、それに合わせて差し替える
    member.roles.cache = { has: (id) => id === 'r-owned' };
    const msg1 = await rp.toggleRole(member, { id: 'r-new' });
    assert.match(msg1, /付けました/);
    assert.deepStrictEqual(added, ['r-new']);
    const msg2 = await rp.toggleRole(member, { id: 'r-owned' });
    assert.match(msg2, /外しました/);
    assert.deepStrictEqual(removed, ['r-owned']);
  });

  await rp.flush();
  fs.rmSync(process.env.ROLE_PANEL_LOCAL_PATH, { force: true });
  console.log(`test-role-panel: ${passed}件すべて成功`);
}

main().catch((error) => {
  console.error('test-role-panel: 失敗', error);
  process.exit(1);
});
