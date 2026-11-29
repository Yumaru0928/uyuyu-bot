'use strict';

// 麻雀 Bot の「レアリティ連動」モード（試作、先生のアイデア 2026-11-18）:
// Bot のアイコンのうゆゆ絵文字のレアリティを見れば、その Bot の強さが分かるようにする。
//
// - ロビーの Bot 強さ設定の第4の選択肢 'rarity' がこのモード。
// - Bot ごとに、ガチャと同じレアリティ重み（SSR 2% / SR 5% / R 10% / N 83%）で
//   通常プール（utils/emojis.js の GACHA_POOL。条件枠・限定枠は含まない）から
//   うゆゆ絵文字を1つ抽選し、その絵文字が Bot のアイコンになる。
// - 強さはレアリティで決まる: SSR→つよい / SR→つよい / R→ふつう / N→よわい。
// - 強さの適用先は従来どおり mahjong-game の botChoosePlay / botChooseCall
//   （weak/normal/strong の3段階）。このモジュールは抽選と対応付けだけを担う。
//
// 乱数は差し替え可能（引数 rng: () => [0,1)）。テストでは固定列を渡して検証する。

const { GACHA_POOL } = require('./emojis.js');
const { RARITY_RATE } = require('./gacha.js');

// ロビーで選べる Bot 強さ設定（従来の3段階＋レアリティ連動）
const BOT_LEVEL_MODES = ['weak', 'normal', 'strong', 'rarity'];

// レアリティ→強さ（mahjong-game の BOT_LEVELS の語彙）
const RARITY_TO_LEVEL = {
  SSR: 'strong',
  SR: 'strong',
  R: 'normal',
  N: 'weak',
};

// ロビー設定値の正規化。不正な値は従来の既定 'normal' に落とす
function normalizeBotLevelMode(v) {
  return BOT_LEVEL_MODES.includes(v) ? v : 'normal';
}

function levelForRarity(rarity) {
  return RARITY_TO_LEVEL[rarity] || 'normal';
}

// レアリティだけを抽選する（重みはガチャと同じ RARITY_RATE、N は残り全部）
function rollRarity(rng = Math.random) {
  const r = rng();
  if (r < RARITY_RATE.SSR) return 'SSR';
  if (r < RARITY_RATE.SSR + RARITY_RATE.SR) return 'SR';
  if (r < RARITY_RATE.SSR + RARITY_RATE.SR + RARITY_RATE.R) return 'R';
  return 'N';
}

// Bot 1体分の抽選: { name, id, rarity, level, icon }
// レアリティを先に引き、そのレアリティの通常プール内から一様に1つ選ぶ
// （ガチャの「レアリティ合計確率をプール内で等分」と同じ考え方）
function drawBotRarity(rng = Math.random) {
  const rarity = rollRarity(rng);
  const group = GACHA_POOL.filter((e) => e.rarity === rarity);
  const idx = Math.min(group.length - 1, Math.floor(rng() * group.length));
  const emoji = group[idx];
  return {
    name: emoji.name,
    id: emoji.id,
    rarity,
    level: levelForRarity(rarity),
    icon: `https://cdn.discordapp.com/emojis/${emoji.id}.png?size=64`,
  };
}

module.exports = {
  BOT_LEVEL_MODES,
  RARITY_TO_LEVEL,
  normalizeBotLevelMode,
  levelForRarity,
  rollRarity,
  drawBotRarity,
};
