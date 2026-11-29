#!/usr/bin/env node
'use strict';

// /remind の純粋ロジック（utils/remind-core.js）のテスト。 node dev/test-remind.js

const assert = require('node:assert');

const {
  MAX_PER_USER,
  emptyData,
  computeFireAt,
  sanitize,
  addReminder,
  listForUser,
  cancelByNumber,
  takeDue,
  formatJst
} = require('../utils/remind-core.js');

const NOW = Date.UTC(2026, 10, 29, 15, 0); // JST 2026-11-30 00:00

function entry(overrides = {}) {
  return {
    id: 'id-1',
    userId: 'user-a',
    channelId: 'chan-1',
    guildId: 'guild-1',
    content: '牛乳を買う',
    fireAt: NOW + 60 * 1000,
    createdAt: NOW,
    ...overrides
  };
}

function main() {
  // ---- computeFireAt ----
  {
    assert.deepStrictEqual(computeFireAt(NOW, 10, 'minutes'), { ok: true, fireAt: NOW + 10 * 60 * 1000 });
    assert.deepStrictEqual(computeFireAt(NOW, 2, 'hours'), { ok: true, fireAt: NOW + 2 * 60 * 60 * 1000 });
    assert.deepStrictEqual(computeFireAt(NOW, 30, 'days'), { ok: true, fireAt: NOW + 30 * 24 * 60 * 60 * 1000 }); // 30日ちょうどはOK
    assert.strictEqual(computeFireAt(NOW, 31, 'days').ok, false);       // 30日超はNG
    assert.strictEqual(computeFireAt(NOW, 30 * 24 * 60 + 1, 'minutes').ok, false);
    assert.strictEqual(computeFireAt(NOW, 0, 'minutes').ok, false);      // 0はNG
    assert.strictEqual(computeFireAt(NOW, -5, 'minutes').ok, false);     // 負数はNG
    assert.strictEqual(computeFireAt(NOW, 1.5, 'hours').ok, false);      // 小数はNG
    assert.strictEqual(computeFireAt(NOW, 10, 'weeks').ok, false);       // 未知の単位はNG
  }

  // ---- addReminder / 上限 ----
  {
    const data = emptyData();
    for (let i = 0; i < MAX_PER_USER; i++) {
      assert.strictEqual(addReminder(data, entry({ id: `id-${i}` })).ok, true);
    }
    // 21件目は上限でNG
    assert.deepStrictEqual(addReminder(data, entry({ id: 'id-over' })), { ok: false, reason: 'limit' });
    assert.strictEqual(data.reminders.length, MAX_PER_USER);
    // 他のユーザーは影響を受けない
    assert.strictEqual(addReminder(data, entry({ id: 'id-b', userId: 'user-b' })).ok, true);
  }

  // ---- listForUser（発火時刻順） ----
  {
    const data = emptyData();
    addReminder(data, entry({ id: 'late', fireAt: NOW + 3000 }));
    addReminder(data, entry({ id: 'early', fireAt: NOW + 1000 }));
    addReminder(data, entry({ id: 'mid', fireAt: NOW + 2000 }));
    addReminder(data, entry({ id: 'other', userId: 'user-b', fireAt: NOW + 500 }));
    assert.deepStrictEqual(listForUser(data, 'user-a').map((r) => r.id), ['early', 'mid', 'late']);
    assert.deepStrictEqual(listForUser(data, 'user-b').map((r) => r.id), ['other']);
    assert.deepStrictEqual(listForUser(data, 'user-none'), []);
  }

  // ---- cancelByNumber（list の番号＝発火時刻順） ----
  {
    const data = emptyData();
    addReminder(data, entry({ id: 'late', fireAt: NOW + 3000, content: '遅い方' }));
    addReminder(data, entry({ id: 'early', fireAt: NOW + 1000, content: '早い方' }));
    addReminder(data, entry({ id: 'other', userId: 'user-b', fireAt: NOW + 500 }));

    const removed = cancelByNumber(data, 'user-a', 1);
    assert.strictEqual(removed.id, 'early'); // 番号1は時刻順で一番早いもの
    assert.deepStrictEqual(data.reminders.map((r) => r.id).sort(), ['late', 'other']);

    assert.strictEqual(cancelByNumber(data, 'user-a', 5), null);  // 範囲外
    assert.strictEqual(cancelByNumber(data, 'user-a', 0), null);  // 0は無効
    // 他人のものは番号指定でも消せない（user-b の一覧に user-a の分は無い）
    assert.strictEqual(cancelByNumber(data, 'user-b', 2), null);
    assert.strictEqual(cancelByNumber(data, 'user-b', 1).id, 'other');
  }

  // ---- takeDue ----
  {
    const data = emptyData();
    addReminder(data, entry({ id: 'past', fireAt: NOW - 1 }));
    addReminder(data, entry({ id: 'just', fireAt: NOW }));
    addReminder(data, entry({ id: 'future', fireAt: NOW + 1 }));
    const due = takeDue(data, NOW);
    assert.deepStrictEqual(due.map((r) => r.id), ['past', 'just']); // 過去分も起動直後に拾う
    assert.deepStrictEqual(data.reminders.map((r) => r.id), ['future']);
    assert.deepStrictEqual(takeDue(data, NOW), []); // 取り切ったら空
  }

  // ---- sanitize ----
  {
    const out = sanitize({
      version: 1,
      reminders: [
        entry(),
        entry({ id: 'bad-fire', fireAt: 'soon' }),       // fireAt が数値でないものは落とす
        entry({ id: 'bad-user', userId: '' }),           // userId が空のものは落とす
        entry({ id: 'bad-content', content: 42 }),       // content が文字列でないものは落とす
        'not-an-object',
        entry({ id: 'dm', guildId: undefined })          // guildId 欠落は null で通す（DM）
      ]
    });
    assert.deepStrictEqual(out.reminders.map((r) => r.id), ['id-1', 'dm']);
    assert.strictEqual(out.reminders[1].guildId, null);

    assert.deepStrictEqual(sanitize({}), { version: 1, reminders: [] }); // 初回（空）は通す
    assert.throws(() => sanitize(null));
    assert.throws(() => sanitize([]));
    assert.throws(() => sanitize({ reminders: 'nope' }));
  }

  // ---- formatJst ----
  {
    // UTC 2026-11-29 15:30 = JST 2026-11-30 00:30（月）
    assert.strictEqual(formatJst(Date.UTC(2026, 10, 29, 15, 30)), '2026/11/30（月） 00:30');
    // UTC 2026-11-29 03:00 = JST 2026-11-29 12:00（日）
    assert.strictEqual(formatJst(Date.UTC(2026, 10, 29, 3, 0)), '2026/11/29（日） 12:00');
  }

  console.log('test-remind: all OK');
}

main();
