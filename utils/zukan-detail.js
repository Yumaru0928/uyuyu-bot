'use strict';

// うゆゆ図鑑の「絵文字の詳細」表示用の情報を組み立てる（コマンドから分離してテスト可能にしてある）
//
// ・通常プール：レアリティ確率（合計を登場中の種類数で等分）と今週のお休み状態を出す
// ・条件枠（SP）：未所持のうちはヒントだけ（フレーバーも伏せる）。所持したら入手条件とフレーバーを開示する

const { GACHA_POOL } = require('./emojis.js');
const { RARITY_RATE, FRAME_SILVER, FRAME_GOLD, getRestingNames, frameTier } = require('./gacha.js');

const TIER_LABEL = { gold: '🥇金枠', silver: '🥈銀枠', normal: '登録済み', none: '未所持' };

const RARITY_COLOR = { SSR: 0xffd700, SR: 0xb28dff, R: 0x4fc3f7, N: 0x9e9e9e, SP: 0xff8a80 };

// 条件枠の入手条件（所持済みのときだけ開示する）。排出率は条件枠1種あたり約3%（utils/gacha.js の CONDITIONAL_RATE）
const CONDITION_TEXT = {
    win: '対戦ゲームで勝った日に引いたガチャに、低確率（約3%）で混ざる',
    night: '深夜0時〜5時（JST）に引いたガチャに、低確率（約3%）で混ざる',
    reaction: 'ガチャからは出ない。「うゆゆ」を含む発言への自動リアクションが変化したときだけ入手できる',
    december: '12月に引いたガチャに、低確率（約3%）で混ざる',
    newyear: '年末年始（12/29〜1/3）に引いたガチャに、低確率（約3%）で混ざる',
    february: '2月に引いたガチャに、低確率（約3%）で混ざる',
    sakura: '3〜4月に引いたガチャに、低確率（約3%）で混ざる',
};

/** 確率（0〜1）を表示用文字列にする: 0.01→'1%'、0.05/6→'0.83%'、0.83/6→'13.83%' */
function formatRate(rate) {
    return `${Math.round(rate * 10000) / 100}%`;
}

/** レアリティの合計確率（N は残り全部） */
function rarityTotal(rarity) {
    if (rarity === 'N') return 1 - RARITY_RATE.SSR - RARITY_RATE.SR - RARITY_RATE.R;
    return RARITY_RATE[rarity] ?? 0;
}

/**
 * 絵文字1種の詳細情報を組み立てる。
 * @param {object} entry GACHA_ALL の要素（name/id/rarity/flavor、SP は condition/hint も）
 * @param {number} count 自分の所持数
 * @param {Date} [date] お休み判定の基準時刻
 */
function buildDetail(entry, count, date = new Date()) {
    const owned = Number.isInteger(count) && count > 0;
    const tier = frameTier(owned ? count : 0);
    const isConditional = Boolean(entry.condition);
    // SP は未所持のうちフレーバーを伏せる（通常プールは未所持でも出す）
    const flavorHidden = isConditional && !owned;

    let frameText;
    if (!owned) frameText = '未所持';
    else if (tier === 'gold') frameText = TIER_LABEL.gold;
    else if (tier === 'silver') frameText = `${TIER_LABEL.silver}（金枠まで あと${FRAME_GOLD - count}個）`;
    else frameText = `${TIER_LABEL.normal}（銀枠まで あと${FRAME_SILVER - count}個）`;

    const restingNames = getRestingNames(date);
    const resting = !isConditional && restingNames.includes(entry.name);

    let obtainText;
    if (isConditional) {
        obtainText = owned
            ? (CONDITION_TEXT[entry.condition] ?? '特殊な条件で入手できる')
            : `？？？（${entry.hint}）`;
    } else {
        const total = rarityTotal(entry.rarity);
        // 登場中の同レアリティ数で等分する。自分がお休み中のときは「登場していたら」の数（+1）で計算する
        const available = GACHA_POOL.filter(e => e.rarity === entry.rarity && !restingNames.includes(e.name)).length;
        const kinds = resting ? available + 1 : Math.max(available, 1);
        obtainText = `ガチャ（${entry.rarity} 合計${formatRate(total)}／登場中は1種あたり約${formatRate(total / kinds)}）`;
        if (resting) obtainText += ' ※今週はお休み中（ガチャに出ない）';
    }

    return {
        name: entry.name,
        id: entry.id,
        rarity: entry.rarity,
        owned,
        count: owned ? count : 0,
        tier,
        tierLabel: TIER_LABEL[tier],
        flavor: flavorHidden ? null : (entry.flavor ?? null),
        flavorHidden,
        frameText,
        obtainText,
        resting,
        color: RARITY_COLOR[entry.rarity] ?? 0x0099ff,
        imageUrl: `https://cdn.discordapp.com/emojis/${entry.id}.png?size=256`,
    };
}

module.exports = { buildDetail, formatRate, rarityTotal, TIER_LABEL, RARITY_COLOR, CONDITION_TEXT };
