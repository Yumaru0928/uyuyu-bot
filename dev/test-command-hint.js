#!/usr/bin/env node
'use strict';

// コマンド文ペースト検知（utils/command-hint.js）のテスト。 node dev/test-command-hint.js

const assert = require('node:assert');
const { detectPastedCommand, buildCommandHint } = require('../utils/command-hint.js');

const names = new Set(['generate', 'chat', 'rank', 'high-low']);

// そのまま貼ったコマンド文を検知する
assert.strictEqual(detectPastedCommand('/generate prompt:A cute yellow electric mouse', names), 'generate');
assert.strictEqual(detectPastedCommand('/generate', names), 'generate');
assert.strictEqual(detectPastedCommand('/chat こんにちは', names), 'chat');
assert.strictEqual(detectPastedCommand('/high-low', names), 'high-low');
assert.strictEqual(detectPastedCommand('  /rank  ', names), 'rank');

// /chat が提示するコードブロック形式（```）でも検知する
assert.strictEqual(detectPastedCommand('```\n/generate prompt:a cat\n```', names), 'generate');
assert.strictEqual(detectPastedCommand('```/generate prompt:a cat```', names), 'generate');
assert.strictEqual(detectPastedCommand('`/generate prompt:a cat`', names), 'generate');

// 文の途中にあるものは検知しない
assert.strictEqual(detectPastedCommand('hello /generate prompt:x', names), null);
assert.strictEqual(detectPastedCommand('プロンプトは /generate で使ってね', names), null);

// 実在しないコマンド名は検知しない
assert.strictEqual(detectPastedCommand('/unknowncmd foo', names), null);
assert.strictEqual(detectPastedCommand('/usr/bin/env node', names), null);

// 通常の文章・空文字
assert.strictEqual(detectPastedCommand('ピカチュウの絵を描いて', names), null);
assert.strictEqual(detectPastedCommand('', names), null);
assert.strictEqual(detectPastedCommand(null, names), null);
assert.strictEqual(detectPastedCommand('/generate prompt:x', new Set()), null);

// 案内文にコマンド名と「候補」の説明が入っている
{
    const hint = buildCommandHint('generate');
    assert.ok(hint.includes('/generate'));
    assert.ok(hint.includes('候補'));
}

console.log('test-command-hint: ok');
