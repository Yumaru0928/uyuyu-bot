#!/usr/bin/env node
'use strict';

// utils/ai-messages.js のテスト。 node dev/test-ai-messages.js
// 特に /chat の質問文の記録（スレッド外の返信履歴の起点）の保存・復元まわり。

const assert = require('node:assert');

function freshModule() {
    const path = require.resolve('../utils/ai-messages.js');
    delete require.cache[path];
    return require(path);
}

// --- 基本の記録 ---
{
    const m = freshModule();
    m.registerAiMessage('100', null);
    m.registerAiMessage('101', '100');
    assert.strictEqual(m.isAiMessage('100'), true);
    assert.strictEqual(m.isAiMessage('999'), false);
    assert.strictEqual(m.getPrevAiMessageId('101'), '100');
    assert.strictEqual(m.getPrevAiMessageId('100'), null);
    assert.strictEqual(m.getAiPrompt('100'), null, '質問文なしで登録したら null');
    console.log('  ✓ 基本の記録（isAiMessage / getPrevAiMessageId）');
}

// --- 質問文の記録 ---
{
    const m = freshModule();
    m.registerAiMessage('200', null, 'クリスマスの話をして');
    m.registerAiMessage('201', '200');
    assert.strictEqual(m.getAiPrompt('200'), 'クリスマスの話をして');
    assert.strictEqual(m.getAiPrompt('201'), null, '2通目には質問文は付かない');
    m.registerAiMessage('202', null, '   ');
    assert.strictEqual(m.getAiPrompt('202'), null, '空白だけの質問文は記録しない');
    m.registerAiMessage('203', null, 'あ'.repeat(5000));
    assert.strictEqual([...m.getAiPrompt('203')].length, 4000, '質問文は4000字で切る');
    console.log('  ✓ 質問文の記録（取得・空白・上限）');
}

// --- 保存と復元（再起動をまたいでも質問文が残る） ---
{
    const m1 = freshModule();
    m1.registerAiMessage('300', null, '最初の質問');
    m1.registerAiMessage('301', '300');
    const saved = JSON.parse(JSON.stringify(m1.exportRecords()));   // JSON化して保存される想定

    const m2 = freshModule();
    m2.importRecords(saved);
    assert.strictEqual(m2.isAiMessage('300'), true);
    assert.strictEqual(m2.getPrevAiMessageId('301'), '300');
    assert.strictEqual(m2.getAiPrompt('300'), '最初の質問', '復元後も質問文が読める');
    assert.strictEqual(m2.isAiMessage('__prompts'), false, '予約キーがメッセージ記録に化けない');
    console.log('  ✓ exportRecords / importRecords の往復で質問文が残る');
}

// --- 旧形式（質問文なし）の保存データも読み込める ---
{
    const m = freshModule();
    const count = m.importRecords({ '400': null, '401': '400' });
    assert.strictEqual(count, 2);
    assert.strictEqual(m.getPrevAiMessageId('401'), '400');
    assert.strictEqual(m.getAiPrompt('400'), null);
    console.log('  ✓ 旧形式のデータも読み込める');
}

// --- 読み込み後に増えた記録が優先される（既存仕様の維持） ---
{
    const m = freshModule();
    m.registerAiMessage('500', null, '新しい質問');
    m.importRecords({ '500': null, '501': null, __prompts: { '501': '古い質問' } });
    assert.strictEqual(m.getAiPrompt('500'), '新しい質問', '現在の記録が読み込みデータより新しい扱い');
    assert.strictEqual(m.getAiPrompt('501'), '古い質問');
    console.log('  ✓ importRecords は現在の記録を優先する');
}

console.log('test-ai-messages: all ok');
