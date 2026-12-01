#!/usr/bin/env node
'use strict';

// 対戦申し込み（保存＋常駐ハンドラ方式）のテスト。 node dev/test-challenge.js
//  ・申し込みを出すと記録が保存され、コレクター無しでボタンに応答できる
//  ・指名された相手以外は操作できない
//  ・辞退でメッセージが更新され記録が消える
//  ・承諾で登録済みの開始処理が呼ばれ記録が消える（二重承諾では二重に始まらない）
//  ・24時間を超えた申し込みは、押された時点で取り消し表示になる
//  ・期限切れの掃除（sweepExpired）がメッセージを更新し、編集できない環境でも記録だけ消える

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uyuyu-challenge-'));
process.env.PENDING_CHALLENGES_LOCAL_PATH = path.join(tmp, 'pending-challenges.json');

const challenge = require('../utils/challenge.js');
const pending = require('../utils/pending-challenges.js');

const PLAYERS = {
  1: { id: 'alice', displayName: 'Alice', isAi: false },
  2: { id: 'bob', displayName: 'Bob', isAi: false },
};

function makeMessage(id, channelId = 'c1') {
  return {
    id, channelId,
    edits: [],
    async edit(p) { this.edits.push(p); return this; },
  };
}

function issuer(userId, message) {
  return {
    user: { id: userId }, channelId: message.channelId,
    replies: [],
    async reply(p) { this.replies.push(p); return {}; },
    async fetchReply() { return message; },
  };
}

function clicker(userId, customId, message) {
  return {
    user: { id: userId }, customId, message,
    replies: [], updates: [],
    async reply(p) { this.replies.push(p); return {}; },
    async update(p) { this.updates.push(p); return {}; },
  };
}

const issue = (msg) =>
  challenge.issueChallenge(issuer('alice', msg), {
    gameId: 'othello', opponent: { id: 'bob' }, players: PLAYERS, level: 'normal', guildId: 'g1',
  });

(async () => {
  const started = [];
  challenge.registerStarter('othello', async (rec, i) => { started.push({ rec, i }); });

  // --- 申し込みを出すと記録が保存される ---
  const msg1 = makeMessage('m1');
  await issue(msg1);
  const rec1 = pending.get('m1');
  assert(rec1, '申し込みが保存された');
  assert.strictEqual(rec1.challengerId, 'alice');
  assert.strictEqual(rec1.opponentId, 'bob');
  assert.strictEqual(rec1.players[2].id, 'bob', '先手・後手の割り当てが保存された');

  // --- 相手以外が押しても何も起きない ---
  const stranger = clicker('carol', 'challenge:accept', msg1);
  await challenge.handleButton(stranger);
  assert.strictEqual(stranger.replies.length, 1, '相手以外には案内が返る');
  assert(pending.get('m1'), '記録は残る');
  assert.strictEqual(started.length, 0, '対局は始まらない');

  // --- 承諾で開始処理が呼ばれ、記録が消える ---
  const accept = clicker('bob', 'challenge:accept', msg1);
  await challenge.handleButton(accept);
  assert.strictEqual(started.length, 1, '承諾で開始処理が呼ばれた');
  assert.strictEqual(started[0].rec.gameId, 'othello');
  assert(!pending.get('m1'), '承諾で記録が消えた');

  // --- 記録のないボタンを押すと案内だけ返る（二重開始しない） ---
  const orphan = clicker('bob', 'challenge:accept', msg1);
  await challenge.handleButton(orphan);
  assert.strictEqual(orphan.replies.length, 1, '処理済みの申し込みには案内が返る');
  assert.strictEqual(started.length, 1, '二重に開始しない');

  // --- 辞退でメッセージが更新され記録が消える ---
  const msg2 = makeMessage('m2');
  await issue(msg2);
  const decline = clicker('bob', 'challenge:decline', msg2);
  await challenge.handleButton(decline);
  assert.strictEqual(decline.updates.length, 1, '辞退でメッセージが更新された');
  assert(decline.updates[0].content.includes('辞退'), '辞退の文面になった');
  assert(!pending.get('m2'), '辞退で記録が消えた');
  assert.strictEqual(started.length, 1, '辞退では対局は始まらない');

  // --- 期限切れ（24時間超）を押すと取り消し表示になり、開始しない ---
  const msg3 = makeMessage('m3');
  await issue(msg3);
  pending.put('m3', { ...pending.get('m3'), createdAt: Date.now() - challenge.TTL_MS - 1000 });
  const late = clicker('bob', 'challenge:accept', msg3);
  await challenge.handleButton(late);
  assert.strictEqual(late.updates.length, 1, '期限切れでメッセージが更新された');
  assert(late.updates[0].content.includes('取り消しました'), '取り消しの文面になった');
  assert(!pending.get('m3'), '期限切れで記録が消えた');
  assert.strictEqual(started.length, 1, '期限切れでは対局は始まらない');

  // --- sweepExpired: 期限切れだけ片付く ---
  const msg4 = makeMessage('m4');
  const msg5 = makeMessage('m5');
  await issue(msg4);
  await issue(msg5);
  pending.put('m4', { ...pending.get('m4'), createdAt: Date.now() - challenge.TTL_MS - 1000 });

  const byId = new Map([['m4', msg4], ['m5', msg5]]);
  const client = {
    channels: {
      fetch: async () => ({ messages: { fetch: async (mid) => byId.get(mid) } }),
    },
  };
  const swept = await challenge.sweepExpired(client);
  assert.strictEqual(swept, 1, '期限切れの1件だけ片付いた');
  assert(!pending.get('m4'), '掃除で記録が消えた');
  assert(pending.get('m5'), '有効な申し込みは残る');
  assert.strictEqual(msg4.edits.length, 1, '掃除でメッセージが取り消し表示になった');
  assert.strictEqual(msg5.edits.length, 0, '有効な申し込みのメッセージは触らない');

  // --- 編集できない環境（チャンネル取得が失敗）でも記録だけは消える ---
  const msg6 = makeMessage('m6');
  await issue(msg6);
  pending.put('m6', { ...pending.get('m6'), createdAt: Date.now() - challenge.TTL_MS - 1000 });
  const brokenClient = {
    channels: { fetch: async () => { throw new Error('Missing Access'); } },
  };
  const swept2 = await challenge.sweepExpired(brokenClient);
  assert.strictEqual(swept2, 1, '編集できない環境でも件数は数える');
  assert(!pending.get('m6'), '編集できない環境でも記録は消えた');

  console.log('CHALLENGE TESTS PASSED');
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
