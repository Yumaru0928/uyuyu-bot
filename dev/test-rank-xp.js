'use strict';

// /rank のレベル制（XP）の検証。
// レベル曲線・XP 加算とレベルアップ判定・v1 データからの種付け・XP ランキング・
// ランクカード描画のスモークまでを確認する。

const assert = require('node:assert');
const core = require('../utils/rank-core.js');

let passed = 0;
function ok(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log('test-rank-xp');

// ---- レベル曲線 ----
ok('レベル0は100XPで卒業する', () => {
  assert.strictEqual(core.xpNeededForLevel(0), 100);
  assert.strictEqual(core.levelStartXp(0), 0);
  assert.strictEqual(core.levelStartXp(1), 100);
});

ok('levelFromXp の境界', () => {
  assert.deepStrictEqual(core.levelFromXp(0), { level: 0, xpIntoLevel: 0, xpNeeded: 100, nextLevelStart: 100 });
  assert.strictEqual(core.levelFromXp(99).level, 0);
  assert.strictEqual(core.levelFromXp(100).level, 1);
  const at255 = core.levelFromXp(255); // Lv1 の必要量は 155
  assert.strictEqual(at255.level, 2);
  assert.strictEqual(at255.xpIntoLevel, 0);
  assert.strictEqual(core.levelFromXp(-5).level, 0);
  assert.strictEqual(core.levelFromXp(NaN).level, 0);
});

// ---- XP 加算 ----
ok('addXp でレベルアップを検出する', () => {
  const data = core.emptyData();
  const r1 = core.addXp(data, 'g1', 'u1', 90);
  assert.strictEqual(r1.xp, 90);
  assert.strictEqual(r1.leveledUp, false);
  const r2 = core.addXp(data, 'g1', 'u1', 15);
  assert.strictEqual(r2.xp, 105);
  assert.strictEqual(r2.level, 1);
  assert.strictEqual(r2.leveledUp, true);
  const r3 = core.addXp(data, 'g1', 'u1', 0);
  assert.strictEqual(r3.leveledUp, false);
});

// ---- 種付け（v1 → v2） ----
ok('seedXpForGuild は発言数とボイス時間から換算する', () => {
  const guild = {
    messages: { u1: 10, u2: 0 },
    voiceSeconds: { u1: 3600, u3: 59 },
    voiceSessions: {},
  };
  const xp = core.seedXpForGuild(guild);
  // u1: 10*20 + 60分*10 = 800 / u2: 0 は含めない / u3: 0分なので含めない
  assert.deepStrictEqual(xp, { u1: 800 });
});

ok('sanitize は xp 無しデータを種付けし、xp 有りは保持する', () => {
  const v1 = { version: 1, guilds: { g1: { messages: { u1: 5 }, voiceSeconds: {}, voiceSessions: {} } } };
  const migrated = core.sanitize(v1);
  assert.strictEqual(migrated.guilds.g1.xp.u1, 100);
  const again = core.sanitize(migrated);
  assert.strictEqual(again.guilds.g1.xp.u1, 100); // 二重種付けしない

  const v2 = { version: 2, guilds: { g1: { messages: { u1: 5 }, voiceSeconds: {}, voiceSessions: {}, xp: { u1: 42 } } } };
  assert.strictEqual(core.sanitize(v2).guilds.g1.xp.u1, 42);
});

// ---- XP ランキングと個人ステータス ----
ok('xpStanding は順位とレベルを返す', () => {
  const data = core.emptyData();
  core.addXp(data, 'g1', 'u1', 300);
  core.addXp(data, 'g1', 'u2', 1000);
  core.addXp(data, 'g1', 'u3', 50);
  const top = core.topWithSelf(data, 'g1', 'xp', 'u1');
  assert.strictEqual(top.top[0].userId, 'u2');
  const standing = core.xpStanding(data, 'g1', 'u1');
  assert.strictEqual(standing.rank, 2);
  assert.strictEqual(standing.total, 3);
  assert.strictEqual(standing.level, core.levelFromXp(300).level);
  const none = core.xpStanding(data, 'g1', 'nobody');
  assert.strictEqual(none.xp, 0);
  assert.strictEqual(none.rank, null);
});

// ---- スパム対策とボイス XP（rank-stats 層） ----
process.env.RANK_LOCAL_PATH = require('node:path').join(
  require('node:os').tmpdir(),
  `rank-stats-test-${process.pid}.json`
);
const rankStats = require('../utils/rank-stats.js');

ok('発言 XP: クールダウンと短文・連投の除外', () => {
  const t0 = 1_800_000_000_000;
  const rng = () => 0; // 常に最小の 15 XP
  const first = rankStats.gainMessageXp('gs1', 'u1', { now: t0, rng, content: 'こんにちは、テストです' });
  assert.strictEqual(first.gained, 15);
  // 30秒後はクールダウン中
  assert.strictEqual(rankStats.gainMessageXp('gs1', 'u1', { now: t0 + 30_000, rng, content: '別の内容の発言です' }).gained, 0);
  // 61秒後でも直前と同じ内容は対象外
  assert.strictEqual(rankStats.gainMessageXp('gs1', 'u1', { now: t0 + 61_000, rng, content: 'こんにちは、テストです' }).gained, 0);
  // 短文は対象外
  assert.strictEqual(rankStats.gainMessageXp('gs1', 'u1', { now: t0 + 122_000, rng, content: 'w' }).gained, 0);
  // 条件を満たせば付与される
  assert.strictEqual(rankStats.gainMessageXp('gs1', 'u1', { now: t0 + 183_000, rng, content: '新しい話題の発言です' }).gained, 15);
});

ok('発言 XP: 1日上限で止まる', () => {
  const rng = () => 0;
  let now = 1_800_100_000_000;
  let total = 0;
  for (let i = 0; i < 200; i++) {
    now += 61_000;
    const r = rankStats.gainMessageXp('gs2', 'u9', { now, rng, content: `発言その${i}です` });
    total += r.gained;
    if (r.gained === 0) break;
  }
  assert.strictEqual(total, core.MESSAGE_XP_DAILY_CAP);
});

ok('ボイス XP: 1人だけのセッションには付かない', () => {
  const t0 = 1_800_200_000_000;
  rankStats.applyVoiceTransition({ guildId: 'gv1', userId: 'u1', fromChannelId: null, toChannelId: 'vc1', afkChannelId: null, now: t0, humans: 1 });
  const left = rankStats.applyVoiceTransition({ guildId: 'gv1', userId: 'u1', fromChannelId: 'vc1', toChannelId: null, afkChannelId: null, now: t0 + 10 * 60_000, humans: null });
  assert.strictEqual(left.settledSeconds, 600);
  assert.strictEqual(left.xp, null);
  assert.strictEqual(rankStats.userStanding('gv1', 'u1').xp, 0);
});

ok('ボイス XP: 2人以上いたセッションには付く', () => {
  const t0 = 1_800_300_000_000;
  rankStats.applyVoiceTransition({ guildId: 'gv2', userId: 'u1', fromChannelId: null, toChannelId: 'vc1', afkChannelId: null, now: t0, humans: 2 });
  const left = rankStats.applyVoiceTransition({ guildId: 'gv2', userId: 'u1', fromChannelId: 'vc1', toChannelId: null, afkChannelId: null, now: t0 + 10 * 60_000, humans: null });
  assert.strictEqual(left.xp.xp, 10 * core.VOICE_XP_PER_MINUTE);
});

ok('ボイス XP: 途中から2人になったセッションにも付く', () => {
  const t0 = 1_800_400_000_000;
  rankStats.applyVoiceTransition({ guildId: 'gv3', userId: 'u1', fromChannelId: null, toChannelId: 'vc1', afkChannelId: null, now: t0, humans: 1 });
  rankStats.noteChannelPopulation('gv3', 'vc1', 2);
  const left = rankStats.applyVoiceTransition({ guildId: 'gv3', userId: 'u1', fromChannelId: 'vc1', toChannelId: null, afkChannelId: null, now: t0 + 5 * 60_000, humans: null });
  assert.ok(left.xp && left.xp.xp > 0);
});

// ---- ランクカード描画スモーク ----
(async () => {
  const rankCard = require('../utils/rank-card.js');
  const buffer = await rankCard.buildRankCard({
    username: 'テストユーザー',
    avatarURL: null,
    rank: 2,
    level: 3,
    xpIntoLevel: 40,
    xpNeeded: 100,
    totalXp: 1234,
  });
  if (buffer === null) {
    console.log('  - canvas が使えない環境のため描画スモークはスキップ');
  } else {
    assert.ok(Buffer.isBuffer(buffer) && buffer.length > 1000, 'PNG バッファが返る');
    assert.strictEqual(buffer[0], 0x89); // PNG マジック
    assert.strictEqual(buffer[1], 0x50);
    console.log('  ✓ ランクカードが PNG で描画できる');
    passed++;
  }
  console.log(`test-rank-xp: ${passed} 件すべて通過`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
