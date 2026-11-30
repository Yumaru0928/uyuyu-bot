#!/usr/bin/env node
'use strict';

// /rank の純粋ロジック（utils/rank-core.js）のテスト。 node dev/test-rank.js

const assert = require('node:assert');

const {
  MAX_SESSION_MS,
  emptyData,
  sanitize,
  addMessage,
  settleVoiceSession,
  applyVoiceTransition,
  buildRanking,
  rankOf,
  topWithSelf,
  formatMessageCount,
  formatVoiceDuration
} = require('../utils/rank-core.js');

const T0 = Date.UTC(2026, 10, 29, 15, 0); // 任意の基準時刻
const MIN = 60 * 1000;
const HOUR = 60 * MIN;

function join(data, { guildId = 'g1', userId = 'u1', from = null, to = 'vc1', afk = 'afk1', now = T0 } = {}) {
  return applyVoiceTransition(data, {
    guildId, userId,
    fromChannelId: from, toChannelId: to, afkChannelId: afk, now
  });
}

function main() {
  // ---- 発言数 ----
  {
    const data = emptyData();
    assert.strictEqual(addMessage(data, 'g1', 'u1'), 1);
    assert.strictEqual(addMessage(data, 'g1', 'u1'), 2);
    assert.strictEqual(addMessage(data, 'g1', 'u2'), 1);
    assert.strictEqual(addMessage(data, 'g2', 'u1'), 1); // サーバーごとに別集計
    assert.deepStrictEqual(buildRanking(data, 'g1', 'messages'), [
      { userId: 'u1', value: 2 },
      { userId: 'u2', value: 1 }
    ]);
    assert.deepStrictEqual(buildRanking(data, 'g-none', 'messages'), []);
  }

  // ---- 並べ替え・順位（同点は userId 順で安定） ----
  {
    const data = emptyData();
    data.guilds.g1 = {
      messages: { u2: 10, u1: 10, u3: 5 },
      voiceSeconds: {},
      voiceSessions: {}
    };
    const entries = buildRanking(data, 'g1', 'messages');
    assert.deepStrictEqual(entries.map(e => e.userId), ['u1', 'u2', 'u3']);
    assert.deepStrictEqual(rankOf(entries, 'u2'), { rank: 2, value: 10 });
    assert.strictEqual(rankOf(entries, 'nobody'), null);

    // トップ圏外でも自分の順位が返る
    const data2 = emptyData();
    const msgs = {};
    for (let i = 1; i <= 12; i++) msgs[`user-${String(i).padStart(2, '0')}`] = 100 - i;
    msgs.me = 1;
    data2.guilds.g1 = { messages: msgs, voiceSeconds: {}, voiceSessions: {} };
    const result = topWithSelf(data2, 'g1', 'messages', 'me');
    assert.strictEqual(result.top.length, 10);
    assert.deepStrictEqual(result.self, { rank: 13, value: 1 });
    assert.strictEqual(result.total, 13);
  }

  // ---- 整形 ----
  {
    assert.strictEqual(formatMessageCount(0), '0 件');
    assert.strictEqual(formatMessageCount(999), '999 件');
    assert.strictEqual(formatMessageCount(1234), '1,234 件');
    assert.strictEqual(formatMessageCount(1234567), '1,234,567 件');

    assert.strictEqual(formatVoiceDuration(0), '1分未満');
    assert.strictEqual(formatVoiceDuration(59), '1分未満');
    assert.strictEqual(formatVoiceDuration(60), '1分');
    assert.strictEqual(formatVoiceDuration(3599), '59分');
    assert.strictEqual(formatVoiceDuration(3600), '1時間');
    assert.strictEqual(formatVoiceDuration(3600 + 34 * 60), '1時間34分');
    assert.strictEqual(formatVoiceDuration(12 * 3600 + 34 * 60), '12時間34分');
  }

  // ---- ボイス: 入室→退出で加算 ----
  {
    const data = emptyData();
    assert.deepStrictEqual(join(data), { changed: true, settledSeconds: 0 });
    assert.deepStrictEqual(data.guilds.g1.voiceSessions.u1, { channelId: 'vc1', joinedAt: T0 });
    const left = join(data, { from: 'vc1', to: null, now: T0 + 90 * MIN });
    assert.deepStrictEqual(left, { changed: true, settledSeconds: 90 * 60 });
    assert.strictEqual(data.guilds.g1.voiceSeconds.u1, 90 * 60);
    assert.deepStrictEqual(data.guilds.g1.voiceSessions, {});
  }

  // ---- ボイス: チャンネル移動はセッション継続（開始時刻を引き継ぐ） ----
  {
    const data = emptyData();
    join(data, { now: T0 });
    const moved = join(data, { from: 'vc1', to: 'vc2', now: T0 + 30 * MIN });
    assert.deepStrictEqual(moved, { changed: true, settledSeconds: 0 });
    assert.deepStrictEqual(data.guilds.g1.voiceSessions.u1, { channelId: 'vc2', joinedAt: T0 });
    const left = join(data, { from: 'vc2', to: null, now: T0 + 60 * MIN });
    assert.strictEqual(left.settledSeconds, 60 * 60); // 移動前の30分も含めて合算
  }

  // ---- ボイス: AFK は数えない ----
  {
    const data = emptyData();
    // AFK に直接入ってもセッションは始まらない
    assert.deepStrictEqual(join(data, { to: 'afk1' }), { changed: false, settledSeconds: 0 });
    assert.strictEqual(data.guilds.g1, undefined);
    // 通常→AFK で精算、AFK→通常で新規セッション、退出で加算
    join(data, { now: T0 });
    const toAfk = join(data, { from: 'vc1', to: 'afk1', now: T0 + 10 * MIN });
    assert.strictEqual(toAfk.settledSeconds, 10 * 60);
    const back = join(data, { from: 'afk1', to: 'vc1', now: T0 + 50 * MIN });
    assert.deepStrictEqual(back, { changed: true, settledSeconds: 0 });
    const left = join(data, { from: 'vc1', to: null, now: T0 + 60 * MIN });
    assert.strictEqual(left.settledSeconds, 10 * 60); // AFK の40分は含まれない
    assert.strictEqual(data.guilds.g1.voiceSeconds.u1, 20 * 60);
  }

  // ---- ボイス: 同チャンネル内の変化（ミュート等）は無視 ----
  {
    const data = emptyData();
    join(data, { now: T0 });
    const same = join(data, { from: 'vc1', to: 'vc1', now: T0 + 5 * MIN });
    assert.deepStrictEqual(same, { changed: false, settledSeconds: 0 });
    assert.deepStrictEqual(data.guilds.g1.voiceSessions.u1, { channelId: 'vc1', joinedAt: T0 });
  }

  // ---- ボイス: 1セッション上限12時間 ----
  {
    const data = emptyData();
    join(data, { now: T0 });
    const left = join(data, { from: 'vc1', to: null, now: T0 + 24 * HOUR });
    assert.strictEqual(left.settledSeconds, MAX_SESSION_MS / 1000);
    assert.strictEqual(data.guilds.g1.voiceSeconds.u1, 12 * 3600);
  }

  // ---- ボイス: セッションが無い退出・時計の巻き戻し ----
  {
    const data = emptyData();
    const left = join(data, { from: 'vc1', to: null, now: T0 });
    assert.deepStrictEqual(left, { changed: false, settledSeconds: 0 });
    join(data, { now: T0 });
    assert.strictEqual(settleVoiceSession(data, 'g1', 'u1', T0 - 1000), 0); // 負の経過は0
  }

  // ---- ボイス: 再起動をまたぐ（sanitize で読み戻したセッションが精算できる） ----
  {
    const restored = sanitize({
      version: 1,
      guilds: {
        g1: {
          messages: { u1: 3 },
          voiceSeconds: { u1: 600 },
          voiceSessions: { u1: { channelId: 'vc1', joinedAt: T0 } }
        }
      }
    });
    const left = join(restored, { from: 'vc1', to: null, now: T0 + 30 * MIN });
    assert.strictEqual(left.settledSeconds, 30 * 60);
    assert.strictEqual(restored.guilds.g1.voiceSeconds.u1, 600 + 30 * 60);
  }

  // ---- sanitize: 不正エントリを落とす / 全体の形が違えば例外 ----
  {
    const cleaned = sanitize({
      guilds: {
        g1: {
          messages: { u1: 5.9, u2: -1, u3: 'x', u4: 7 },
          voiceSeconds: { u1: 120 },
          voiceSessions: {
            u1: { channelId: 'vc1', joinedAt: T0 },
            u2: { channelId: '', joinedAt: T0 },
            u3: { channelId: 'vc1', joinedAt: -5 },
            u4: null
          }
        },
        g2: 'garbage'
      }
    });
    assert.deepStrictEqual(cleaned.guilds.g1.messages, { u1: 5, u4: 7 });
    assert.deepStrictEqual(cleaned.guilds.g1.voiceSessions, { u1: { channelId: 'vc1', joinedAt: T0 } });
    assert.strictEqual(cleaned.guilds.g2, undefined);
    assert.throws(() => sanitize(null));
    assert.throws(() => sanitize([]));
    assert.throws(() => sanitize({ guilds: [] }));
    assert.deepStrictEqual(sanitize({}), { version: 2, guilds: {} });
  }

  console.log('test-rank: OK');
}

main();
