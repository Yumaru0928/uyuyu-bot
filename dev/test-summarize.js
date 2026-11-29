#!/usr/bin/env node
'use strict';

// /summarize のテキスト整形（utils/summarize-text.js）のテスト。 node dev/test-summarize.js

const assert = require('node:assert');

const {
  MAX_TRANSCRIPT_CHARS,
  EMBED_DESCRIPTION_LIMIT,
  filterSummarizable,
  formatTimeJst,
  truncateChars,
  buildTranscript,
  buildSummaryPrompt,
  truncateForEmbed
} = require('../utils/summarize-text.js');

// JST 2026-11-29 23:05 のタイムスタンプ（JST = UTC+9）
const T0 = Date.UTC(2026, 10, 29, 14, 5);

function msg(overrides = {}) {
  return {
    authorName: 'ゆまる',
    content: 'こんにちは',
    createdAt: T0,
    ownBot: false,
    ...overrides
  };
}

function main() {
  // ---- filterSummarizable ----
  {
    const input = [
      msg(),
      msg({ ownBot: true, content: 'Bot の発言' }),       // Bot 自身は除外
      msg({ content: '' }),                                // 空本文は除外
      msg({ content: '   \n  ' }),                         // 空白だけも除外
      msg({ content: '写真だけのつもりが本文あり' })
    ];
    const out = filterSummarizable(input);
    assert.strictEqual(out.length, 2);
    assert.strictEqual(out[0].content, 'こんにちは');
    assert.strictEqual(out[1].content, '写真だけのつもりが本文あり');
  }

  // ---- formatTimeJst ----
  {
    assert.strictEqual(formatTimeJst(T0), '23:05');
    // UTC 2026-11-29 15:30 = JST 11-30 00:30（日付を跨いでも時刻だけ返す）
    assert.strictEqual(formatTimeJst(Date.UTC(2026, 10, 29, 15, 30)), '00:30');
  }

  // ---- truncateChars ----
  {
    assert.strictEqual(truncateChars('あいう', 5), 'あいう');
    assert.strictEqual(truncateChars('あいうえおか', 3), 'あいう…');
    // サロゲートペア（絵文字）を壊さない
    assert.strictEqual(truncateChars('😀😀😀😀', 2), '😀😀…');
  }

  // ---- buildTranscript ----
  {
    const { text, used, dropped } = buildTranscript([
      msg({ authorName: 'A', content: '1つ目\n改行あり', createdAt: T0 }),
      msg({ authorName: 'B', content: '2つ目', createdAt: T0 + 60 * 1000 })
    ]);
    assert.strictEqual(used, 2);
    assert.strictEqual(dropped, 0);
    const lines = text.split('\n');
    assert.strictEqual(lines.length, 2);
    assert.strictEqual(lines[0], '[23:05] A: 1つ目 改行あり'); // 改行は空白に潰れる
    assert.strictEqual(lines[1], '[23:06] B: 2つ目');
  }
  {
    // 全体上限を超える場合は古い方から落ちる
    const many = [];
    for (let i = 0; i < 100; i++) {
      many.push(msg({ authorName: `user${i}`, content: 'あ'.repeat(500), createdAt: T0 + i * 1000 }));
    }
    const { text, used, dropped } = buildTranscript(many);
    assert.ok([...text].length <= MAX_TRANSCRIPT_CHARS, '上限以内に収まる');
    assert.strictEqual(used + dropped, 100);
    assert.ok(dropped > 0, '古い発言が落ちている');
    assert.ok(text.includes('user99'), '一番新しい発言は残る');
    assert.ok(!text.includes('user0:'), '一番古い発言は落ちている');
  }

  // ---- buildSummaryPrompt ----
  {
    const prompt = buildSummaryPrompt('[23:05] A: テスト', 1);
    assert.ok(prompt.includes('話題の流れ'));
    assert.ok(prompt.includes('決まったこと・結論'));
    assert.ok(prompt.includes('未決事項・宿題'));
    assert.ok(prompt.includes('[23:05] A: テスト'));
    assert.ok(prompt.includes('1件'));
  }

  // ---- truncateForEmbed ----
  {
    assert.strictEqual(truncateForEmbed('短い要約'), '短い要約');
    const long = 'あ'.repeat(EMBED_DESCRIPTION_LIMIT + 500);
    const out = truncateForEmbed(long);
    assert.strictEqual([...out].length, EMBED_DESCRIPTION_LIMIT);
    assert.ok(out.endsWith('…（長いため省略しました）'));
  }

  console.log('test-summarize: OK');
}

main();
