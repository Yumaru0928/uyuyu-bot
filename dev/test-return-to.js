#!/usr/bin/env node
'use strict';

// ログイン後の戻り先（utils/return-to.js）のテスト。 node dev/test-return-to.js

const assert = require('node:assert');

const { sanitizeReturnTo, returnToFromReferer } = require('../utils/return-to.js');

// --- sanitizeReturnTo：許可されるもの ---
assert.strictEqual(sanitizeReturnTo('/dashboard'), '/dashboard');
assert.strictEqual(sanitizeReturnTo('/play/mahjong'), '/play/mahjong');
assert.strictEqual(sanitizeReturnTo('/play/mahjong?room=NGVKEJ'), '/play/mahjong?room=NGVKEJ');
assert.strictEqual(sanitizeReturnTo('/play/kifu/ABC123'), '/play/kifu/ABC123');
assert.strictEqual(sanitizeReturnTo('  /play/babanuki  '), '/play/babanuki'); // 前後の空白は除去

// --- sanitizeReturnTo：拒否されるもの ---
assert.strictEqual(sanitizeReturnTo(''), null);
assert.strictEqual(sanitizeReturnTo(null), null);
assert.strictEqual(sanitizeReturnTo(undefined), null);
assert.strictEqual(sanitizeReturnTo(42), null);
assert.strictEqual(sanitizeReturnTo('dashboard'), null); // / で始まらない
assert.strictEqual(sanitizeReturnTo('https://evil.example/play'), null); // 絶対URL
assert.strictEqual(sanitizeReturnTo('//evil.example/play'), null); // プロトコル相対URL
assert.strictEqual(sanitizeReturnTo('/play\\@evil.example'), null); // バックスラッシュ
assert.strictEqual(sanitizeReturnTo('/play mahjong'), null); // 空白を含む
assert.strictEqual(sanitizeReturnTo('/auth'), null); // 認証ルート自身
assert.strictEqual(sanitizeReturnTo('/auth/discord'), null);
assert.strictEqual(sanitizeReturnTo('/auth/discord?returnTo=/play/mahjong'), null);
assert.strictEqual(sanitizeReturnTo('/' + 'a'.repeat(600)), null); // 長すぎる

// --- returnToFromReferer ---
const HOST = 'uyuyu-bot.onrender.com';
assert.strictEqual(
    returnToFromReferer('https://uyuyu-bot.onrender.com/play/mahjong?room=4S26FN', HOST),
    '/play/mahjong?room=4S26FN'
);
assert.strictEqual(returnToFromReferer('https://uyuyu-bot.onrender.com/', HOST), null); // トップは対象外
assert.strictEqual(returnToFromReferer('https://evil.example/play/mahjong', HOST), null); // 他ホスト
assert.strictEqual(returnToFromReferer('not a url', HOST), null);
assert.strictEqual(returnToFromReferer('', HOST), null);
assert.strictEqual(returnToFromReferer(undefined, HOST), null);
assert.strictEqual(returnToFromReferer('https://uyuyu-bot.onrender.com/play/mahjong', undefined), null);

console.log('test-return-to: all passed');
