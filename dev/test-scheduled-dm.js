#!/usr/bin/env node
'use strict';

// 所有者への一斉DM予約（!dmall-at）のテスト。 node dev/test-scheduled-dm.js
// ストアのローカル保存先は一時ファイルに逃がす（リポジトリを汚さない）。

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.SCHEDULED_OWNER_DM_LOCAL_PATH = path.join(
  fs.mkdtempSync(path.join(os.tmpdir(), 'sched-dm-')), 'scheduled-owner-dms.json');

const scheduled = require('../utils/scheduled-owner-dm.js');
const { handleDmallAtCommand } = require('../utils/owner-dm.js');

let passed = 0;
async function test(name, fn) {
  // ストアを空にしてから各テストを始める
  scheduled.takeDueEntries(Number.MAX_SAFE_INTEGER);
  await fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

const NOW = Date.UTC(2026, 11, 1, 1, 0, 0); // JST 2026-12-01 10:00
const BODY = '# お知らせ\n本文です。';

(async () => {
  await test('jstTodayEpoch: 11:00 JST は 02:00 UTC', () => {
    assert.equal(scheduled.jstTodayEpoch(11, 0, NOW), Date.UTC(2026, 11, 1, 2, 0, 0));
    assert.equal(scheduled.jstTodayEpoch(0, 30, NOW), Date.UTC(2026, 10, 30, 15, 30, 0));
  });

  await test('parse: 改行区切りの本文を受け付ける', () => {
    const r = scheduled.parseDmallAtCommand(`!dmall-at 11:00\n${BODY}`, NOW);
    assert.equal(r.ok, true);
    assert.equal(r.fireAt, Date.UTC(2026, 11, 1, 2, 0, 0));
    assert.equal(r.body, BODY);
  });

  await test('parse: 同じ行の本文も受け付ける', () => {
    const r = scheduled.parseDmallAtCommand('!dmall-at 11:00 本文です', NOW);
    assert.equal(r.ok, true);
    assert.equal(r.body, '本文です');
  });

  await test('parse: 過ぎた時刻は past', () => {
    const r = scheduled.parseDmallAtCommand('!dmall-at 09:59\n本文', NOW);
    assert.deepEqual(r, { ok: false, reason: 'past' });
  });

  await test('parse: 形式が違えば format、コマンドでなければ null', () => {
    assert.deepEqual(scheduled.parseDmallAtCommand('!dmall-at あした\n本文', NOW), { ok: false, reason: 'format' });
    assert.deepEqual(scheduled.parseDmallAtCommand('!dmall-at 25:00\n本文', NOW), { ok: false, reason: 'format' });
    assert.equal(scheduled.parseDmallAtCommand('こんにちは', NOW), null);
    assert.equal(scheduled.parseDmallAtCommand('!dmowner 123 本文', NOW), null);
  });

  await test('parse: 日付指定（当日・未来）を受け付ける', () => {
    const sameDay = scheduled.parseDmallAtCommand(`!dmall-at 2026-12-01 11:00\n${BODY}`, NOW);
    assert.equal(sameDay.ok, true);
    assert.equal(sameDay.fireAt, Date.UTC(2026, 11, 1, 2, 0, 0));
    const future = scheduled.parseDmallAtCommand(`!dmall-at 2027-01-01 11:00\n${BODY}`, NOW);
    assert.equal(future.ok, true);
    assert.equal(future.fireAt, Date.UTC(2027, 0, 1, 2, 0, 0));
  });

  await test('parse: 過去の日付は past、存在しない日付は format', () => {
    assert.deepEqual(
      scheduled.parseDmallAtCommand('!dmall-at 2026-11-30 11:00\n本文', NOW),
      { ok: false, reason: 'past' });
    assert.deepEqual(
      scheduled.parseDmallAtCommand('!dmall-at 2027-02-30 11:00\n本文', NOW),
      { ok: false, reason: 'format' });
    assert.deepEqual(
      scheduled.parseDmallAtCommand('!dmall-at 2026-13-01 11:00\n本文', NOW),
      { ok: false, reason: 'format' });
  });

  await test('parse: 2000字超は too-long', () => {
    const r = scheduled.parseDmallAtCommand(`!dmall-at 11:00\n${'あ'.repeat(2001)}`, NOW);
    assert.deepEqual(r, { ok: false, reason: 'too-long' });
  });

  await test('queue → takeDue: 期限前は残り、期限が来たら取り出せる', () => {
    const entry = scheduled.queueBroadcast({
      channelId: 'chan-1', body: BODY, fireAt: NOW + 60_000, guildIds: ['g1', 'g2'],
    });
    assert.equal(scheduled.listEntries().length, 1);
    assert.equal(scheduled.takeDueEntries(NOW).length, 0);
    const due = scheduled.takeDueEntries(NOW + 60_000);
    assert.equal(due.length, 1);
    assert.equal(due[0].id, entry.id);
    assert.equal(scheduled.listEntries().length, 0);
  });

  // handleDmallAtCommand 用の偽物（所有者判定は client.application.fetch 経由）
  const OWNER_ID = '111111111111111111';

  function fakeMessage({ authorId = OWNER_ID, content, guildId = 'g-origin' } = {}) {
    const replies = [];
    const guilds = new Map([
      ['g-origin', { id: 'g-origin', name: '公式サーバー' }],
      ['g-a', { id: 'g-a', name: 'サーバーA' }],
      ['g-b', { id: 'g-b', name: 'サーバーB' }],
    ]);
    return {
      content,
      author: { id: authorId },
      guildId,
      channelId: 'chan-1',
      client: {
        application: { fetch: async () => ({ owner: { id: OWNER_ID } }) },
        guilds: { cache: guilds },
      },
      reply: async (payload) => { replies.push(payload.content); },
      _replies: replies,
    };
  }

  await test('handler: 所有者以外は無反応', async () => {
    const msg = fakeMessage({ authorId: '999999999999999999', content: `!dmall-at 23:59\n${BODY}` });
    assert.equal(await handleDmallAtCommand(msg), false);
    assert.equal(scheduled.listEntries().length, 0);
  });

  await test('handler: 予約でき、コマンドを打ったサーバーは対象から外れる', async () => {
    const msg = fakeMessage({ content: `!dmall-at 23:59\n${BODY}` });
    assert.equal(await handleDmallAtCommand(msg), true);
    const entries = scheduled.listEntries();
    assert.equal(entries.length, 1);
    assert.deepEqual(entries[0].guildIds, ['g-a', 'g-b']);
    assert.match(msg._replies[0], /23:59/);
    assert.match(msg._replies[0], /2サーバー/);
  });

  await test('fire: 成功と失敗を集計し、結果をチャンネルへ報告する', async () => {
    const sent = [];
    const reports = [];
    const client = {
      guilds: {
        cache: new Map(),
        fetch: async (id) => ({
          g1: { id: 'g1', name: 'サーバー1', ownerId: 'u1' },
          g2: { id: 'g2', name: 'サーバー2', ownerId: 'u2' },
          g3: { id: 'g3', name: 'サーバー3', ownerId: 'u1' },
        }[id]),
      },
      users: {
        fetch: async (id) => ({
          send: async (body) => {
            if (id === 'u2') throw new Error('DM closed');
            sent.push({ id, body });
          },
        }),
      },
      channels: {
        fetch: async () => ({ send: async (text) => { reports.push(text); } }),
      },
    };
    const results = await scheduled.fireEntry(client, {
      id: 'e1', channelId: 'chan-1', body: BODY, fireAt: NOW, guildIds: ['g1', 'g2', 'g3'], createdAt: NOW,
    });
    assert.deepEqual(results.map((r) => r.ok), [true, false, true]);
    assert.equal(results[2].duplicate, true);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].body.embeds.length, 1);
    assert.equal(sent[0].body.embeds[0].data.title, 'お知らせ');
    assert.equal(sent[0].body.embeds[0].data.description, '本文です。');
    assert.match(reports[0], /成功 1／2 件/);
    assert.match(reports[0], /✓ サーバー1/);
    assert.match(reports[0], /✗ サーバー2/);
    assert.match(reports[0], /重複省略 1 件/);
  });

  console.log(`test-scheduled-dm: ${passed} 件すべて成功`);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
