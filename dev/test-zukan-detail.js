'use strict';

// 図鑑の絵文字詳細（utils/zukan-detail.js）の検証
// 実行: node dev/test-zukan-detail.js

const assert = require('node:assert');
const { GACHA_ALL } = require('../utils/emojis.js');
const { buildDetail, formatRate } = require('../utils/zukan-detail.js');

const byName = (name) => GACHA_ALL.find(e => e.name === name);
const DATE = new Date('2026-12-02T00:00:00+09:00');

// --- formatRate ---
assert.strictEqual(formatRate(0.01), '1%');
assert.strictEqual(formatRate(0.02), '2%');
assert.strictEqual(formatRate(0.05 / 6), '0.83%');
assert.strictEqual(formatRate(0.83 / 6), '13.83%');
assert.strictEqual(formatRate(0.1 / 9), '1.11%');

// --- 全種にフレーバーが付いている ---
for (const e of GACHA_ALL) {
    assert.ok(typeof e.flavor === 'string' && e.flavor.length > 0, `${e.name} にフレーバーがある`);
}

// --- SSR（uyuyun・所持3個）：確率1%・銀枠まであと27個 ---
{
    const d = buildDetail(byName('uyuyun'), 3, DATE);
    assert.strictEqual(d.rarity, 'SSR');
    assert.strictEqual(d.owned, true);
    assert.ok(d.flavor.includes('佐渡ヶ島'), 'フレーバーが表示される');
    assert.strictEqual(d.flavorHidden, false);
    assert.ok(d.frameText.includes('あと27個'), `銀枠までの残り: ${d.frameText}`);
    assert.ok(d.obtainText.includes('SSR 合計2%'), d.obtainText);
    assert.ok(d.obtainText.includes('約1%'), `SSRは2種で等分=1%: ${d.obtainText}`);
    assert.strictEqual(d.resting, false, 'SSRはお休みにならない');
    assert.ok(d.imageUrl.includes('1558816474267910154'), '画像URLに絵文字IDが入る');
}

// --- R（uyuyu_blur・所持17個）：銀枠まであと13個 ---
{
    const d = buildDetail(byName('uyuyu_blur'), 17, DATE);
    assert.ok(d.frameText.includes('あと13個'), d.frameText);
    assert.ok(d.obtainText.includes('R 合計10%'), d.obtainText);
    assert.ok(d.flavor.includes('ぼかし'), 'フレーバーが表示される');
}

// --- 金枠（100個）・銀枠（30個）の境界 ---
{
    assert.ok(buildDetail(byName('uyuyu'), 100, DATE).frameText.includes('金枠'));
    const silver = buildDetail(byName('uyuyu'), 30, DATE);
    assert.ok(silver.frameText.includes('銀枠') && silver.frameText.includes('あと70個'), silver.frameText);
    const none = buildDetail(byName('uyuyu'), 0, DATE);
    assert.strictEqual(none.owned, false);
    assert.strictEqual(none.frameText, '未所持');
    assert.ok(none.flavor, '通常プールは未所持でもフレーバーが見える');
}

// --- SP 未所持（uyuyu_santa）：フレーバーを伏せ、ヒントだけ ---
{
    const d = buildDetail(byName('uyuyu_santa'), 0, DATE);
    assert.strictEqual(d.flavor, null);
    assert.strictEqual(d.flavorHidden, true);
    assert.ok(d.obtainText.startsWith('？？？'), d.obtainText);
    assert.ok(d.obtainText.includes('12月にだけ姿を見せる'), 'ヒントが含まれる');
    assert.ok(!d.obtainText.includes('低確率'), '入手条件は開示しない');
}

// --- SP 所持済み（uyuyu_santa / uyuyu_take / rolling_uyuyu）：条件とフレーバーを開示 ---
{
    const santa = buildDetail(byName('uyuyu_santa'), 1, DATE);
    assert.ok(santa.flavor.includes('サンタ帽'), 'フレーバーが開示される');
    assert.ok(santa.obtainText.includes('12月'), santa.obtainText);

    const take = buildDetail(byName('uyuyu_take'), 2, DATE);
    assert.ok(take.flavor.includes('しいたけの傘'), take.flavor);
    assert.ok(take.obtainText.includes('勝った日'), take.obtainText);

    const rolling = buildDetail(byName('rolling_uyuyu'), 1, DATE);
    assert.ok(rolling.obtainText.includes('自動リアクション'), rolling.obtainText);
    assert.ok(rolling.obtainText.includes('ガチャからは出ない'), rolling.obtainText);
}

console.log('test-zukan-detail: all ok');
