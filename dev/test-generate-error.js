'use strict';

const assert = require('node:assert');
const { describeGenerateError } = require('../utils/generate-error');

// NSFW（コンテンツフィルター拒否）
{
    const msg = describeGenerateError(new Error('AiError: AiError: Input prompt contains NSFW content. (da80c62f)'));
    assert.ok(msg.includes('コンテンツフィルター'), 'NSFW はフィルター向け文面になる');
    assert.ok(!msg.includes('混雑'), 'NSFW で混雑とは言わない');
}

// 認証エラー
{
    const msg = describeGenerateError(new Error('Authentication error'));
    assert.ok(msg.includes('設定側'), '認証エラーは設定側の文面になる');
}
{
    const msg = describeGenerateError(new Error('Cloudflare APIの認証情報が設定されていません。'));
    assert.ok(msg.includes('設定側'), '認証情報未設定は設定側の文面になる');
}

// それ以外は従来どおり制限・混雑の文面
{
    const msg = describeGenerateError(new Error('Service unavailable'));
    assert.ok(msg.includes('制限や混雑'), '汎用エラーは制限・混雑の文面になる');
}
{
    const msg = describeGenerateError(null);
    assert.ok(msg.includes('制限や混雑'), 'null でも落ちず汎用文面になる');
}
{
    const msg = describeGenerateError(undefined);
    assert.ok(msg.length > 0, 'undefined でも文面が返る');
}

console.log('test-generate-error: all passed');
