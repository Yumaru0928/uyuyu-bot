'use strict';

// mahjong-bot-rarity（レアリティ連動モードの抽選・対応付け）の単体チェック:
// - 設定値の正規化（'rarity' を含む4値のみ通し、それ以外は 'normal'）
// - レアリティ→強さの対応（SSR/SR→strong、R→normal、N→weak）
// - レアリティ抽選の境界（ガチャと同じ SSR 2% / SR 5% / R 10% / N 83%）
// - 抽選結果は通常プール（GACHA_POOL）の中だけで、条件枠は絶対に出ない
// - 固定シードでの分布が重みどおりになること
const assert = require('node:assert');
const {
  BOT_LEVEL_MODES,
  normalizeBotLevelMode,
  levelForRarity,
  rollRarity,
  drawBotRarity,
} = require('../utils/mahjong-bot-rarity.js');
const { GACHA_POOL, GACHA_CONDITIONALS } = require('../utils/emojis.js');
const { RARITY_RATE } = require('../utils/gacha.js');

// ---- 設定値の正規化 ----
assert.deepStrictEqual(BOT_LEVEL_MODES, ['weak', 'normal', 'strong', 'rarity']);
assert.strictEqual(normalizeBotLevelMode('rarity'), 'rarity');
assert.strictEqual(normalizeBotLevelMode('weak'), 'weak');
assert.strictEqual(normalizeBotLevelMode('normal'), 'normal');
assert.strictEqual(normalizeBotLevelMode('strong'), 'strong');
assert.strictEqual(normalizeBotLevelMode('RARITY'), 'normal');
assert.strictEqual(normalizeBotLevelMode(''), 'normal');
assert.strictEqual(normalizeBotLevelMode(undefined), 'normal');
assert.strictEqual(normalizeBotLevelMode(null), 'normal');
console.log('normalizeBotLevelMode OK');

// ---- レアリティ→強さ ----
assert.strictEqual(levelForRarity('SSR'), 'strong');
assert.strictEqual(levelForRarity('SR'), 'strong');
assert.strictEqual(levelForRarity('R'), 'normal');
assert.strictEqual(levelForRarity('N'), 'weak');
assert.strictEqual(levelForRarity('SP'), 'normal'); // 未知のレアリティは安全側
console.log('levelForRarity OK');

// ---- レアリティ抽選の境界（rng を固定して確認） ----
const at = (v) => () => v;
assert.strictEqual(rollRarity(at(0)), 'SSR');
assert.strictEqual(rollRarity(at(RARITY_RATE.SSR - 1e-9)), 'SSR');
assert.strictEqual(rollRarity(at(RARITY_RATE.SSR)), 'SR');
assert.strictEqual(rollRarity(at(RARITY_RATE.SSR + RARITY_RATE.SR - 1e-9)), 'SR');
assert.strictEqual(rollRarity(at(RARITY_RATE.SSR + RARITY_RATE.SR)), 'R');
assert.strictEqual(rollRarity(at(RARITY_RATE.SSR + RARITY_RATE.SR + RARITY_RATE.R - 1e-9)), 'R');
assert.strictEqual(rollRarity(at(RARITY_RATE.SSR + RARITY_RATE.SR + RARITY_RATE.R)), 'N');
assert.strictEqual(rollRarity(at(0.999999)), 'N');
console.log('rollRarity boundaries OK');

// ---- 抽選（rng の列を差し替えて結果を固定） ----
function seq(values) {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
}
// SSR を引き、グループの先頭（uyuyun）を選ぶ
{
  const d = drawBotRarity(seq([0, 0]));
  assert.strictEqual(d.rarity, 'SSR');
  assert.strictEqual(d.name, 'uyuyun');
  assert.strictEqual(d.level, 'strong');
  assert.strictEqual(d.icon, `https://cdn.discordapp.com/emojis/${d.id}.png?size=64`);
}
// N を引き、グループの先頭（uyuyu）を選ぶ → よわい
{
  const d = drawBotRarity(seq([0.5, 0]));
  assert.strictEqual(d.rarity, 'N');
  assert.strictEqual(d.name, 'uyuyu');
  assert.strictEqual(d.level, 'weak');
}
// R を引き、グループの末尾を選ぶ → ふつう
{
  const rGroup = GACHA_POOL.filter((e) => e.rarity === 'R');
  const d = drawBotRarity(seq([0.1, 0.999999]));
  assert.strictEqual(d.rarity, 'R');
  assert.strictEqual(d.name, rGroup[rGroup.length - 1].name);
  assert.strictEqual(d.level, 'normal');
}
// rng が 1 を返しても範囲外アクセスしない
{
  const d = drawBotRarity(at(1));
  assert.ok(GACHA_POOL.some((e) => e.name === d.name));
}
console.log('drawBotRarity fixed-rng OK');

// ---- 抽選結果はいつも通常プールの中（条件枠は出ない） ----
{
  const poolNames = new Set(GACHA_POOL.map((e) => e.name));
  const condNames = new Set(GACHA_CONDITIONALS.map((e) => e.name));
  for (let i = 0; i < 2000; i++) {
    const d = drawBotRarity();
    assert.ok(poolNames.has(d.name), `pool 外の絵文字が出た: ${d.name}`);
    assert.ok(!condNames.has(d.name), `条件枠が出た: ${d.name}`);
    const entry = GACHA_POOL.find((e) => e.name === d.name);
    assert.strictEqual(d.rarity, entry.rarity);
    assert.strictEqual(d.id, entry.id);
    assert.strictEqual(d.level, levelForRarity(d.rarity));
  }
}
console.log('drawBotRarity pool membership OK');

// ---- 分布（固定シード LCG で重みどおりか） ----
{
  let s = 123456789;
  const lcg = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
  const N = 20000;
  const counts = { SSR: 0, SR: 0, R: 0, N: 0 };
  const levelCounts = { strong: 0, normal: 0, weak: 0 };
  for (let i = 0; i < N; i++) {
    const d = drawBotRarity(lcg);
    counts[d.rarity]++;
    levelCounts[d.level]++;
  }
  const share = (k) => counts[k] / N;
  assert.ok(share('SSR') > 0.01 && share('SSR') < 0.032, `SSR 分布が想定外: ${share('SSR')}`);
  assert.ok(share('SR') > 0.036 && share('SR') < 0.066, `SR 分布が想定外: ${share('SR')}`);
  assert.ok(share('R') > 0.082 && share('R') < 0.12, `R 分布が想定外: ${share('R')}`);
  assert.ok(share('N') > 0.80 && share('N') < 0.86, `N 分布が想定外: ${share('N')}`);
  // strong は SSR+SR = 7% 前後のはず
  const strongShare = levelCounts.strong / N;
  assert.ok(strongShare > 0.055 && strongShare < 0.088, `strong 分布が想定外: ${strongShare}`);
  console.log('distribution OK', counts);
}

console.log('test-mahjong-bot-rarity: all OK');
