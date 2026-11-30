#!/usr/bin/env node
'use strict';

// コマンド返信Embedへの💡Tips自動付与（utils/tips.js）のテスト。 node dev/test-tips.js

const assert = require('node:assert');

const { TIPS, GLOBAL_TIPS, FLAVOR_TIPS, TIP_FIELD_NAME, pickTip, addTipToEmbed, applyTipsToPayload, wrapInteraction } = require('../utils/tips.js');

// --- pickTip：同じseedでは決定的 ---
{
    const a = pickTip('uyuyu-gacha', '1234567890');
    const b = pickTip('uyuyu-gacha', '1234567890');
    assert.strictEqual(a, b);
}

// --- pickTip：全コマンドで最低1つ返り、いずれかのプールから選ばれる ---
{
    const all = new Set([...Object.values(TIPS).flat(), ...GLOBAL_TIPS, ...FLAVOR_TIPS]);
    for (const name of Object.keys(TIPS)) {
        const tip = pickTip(name, 'seed-' + name);
        assert.ok(typeof tip === 'string' && tip.length > 0, `${name} のTipsが空でない`);
        assert.ok(all.has(tip), `${name} のTipがいずれかのプールに含まれる`);
    }
    // 未知のコマンドでも何か返る
    assert.ok(all.has(pickTip('no-such-command', 'x')));
}

// --- pickTip：seedを変えると実用・紹介・ネタの各プールから出る（配分の確認） ---
{
    const seen = { own: 0, global: 0, flavor: 0 };
    for (let i = 0; i < 300; i++) {
        const tip = pickTip('uyuyu-gacha', 'seed-' + i);
        if (TIPS['uyuyu-gacha'].includes(tip)) seen.own++;
        else if (GLOBAL_TIPS.includes(tip)) seen.global++;
        else if (FLAVOR_TIPS.includes(tip)) seen.flavor++;
    }
    assert.ok(seen.own > 0, '自コマンドのTipsも出る');
    assert.ok(seen.global > 0, '他機能紹介も出る');
    assert.ok(seen.flavor > 0, 'ネタも出る');
    assert.ok(seen.flavor > seen.own, 'ネタが実用より多い配分になっている');
}

// --- addTipToEmbed：プレーンオブジェクト ---
{
    const embed = { title: 'test', fields: [{ name: 'a', value: 'b', inline: false }] };
    assert.strictEqual(addTipToEmbed(embed, 'rank', 'seed1'), true);
    assert.strictEqual(embed.fields.length, 2);
    assert.strictEqual(embed.fields[1].name, TIP_FIELD_NAME);
    // 2回目は付与済みなので足さない
    assert.strictEqual(addTipToEmbed(embed, 'rank', 'seed1'), false);
    assert.strictEqual(embed.fields.length, 2);
}

// --- addTipToEmbed：fieldsなし・上限・不正な入力 ---
{
    const bare = { title: 'no fields' };
    assert.strictEqual(addTipToEmbed(bare, 'rank', 's'), true);
    assert.strictEqual(bare.fields.length, 1);

    const full = { fields: Array.from({ length: 25 }, (_, i) => ({ name: 'f' + i, value: 'v' })) };
    assert.strictEqual(addTipToEmbed(full, 'rank', 's'), false);
    assert.strictEqual(full.fields.length, 25);

    assert.strictEqual(addTipToEmbed(null, 'rank', 's'), false);
    assert.strictEqual(addTipToEmbed('string', 'rank', 's'), false);
}

// --- addTipToEmbed：EmbedBuilder ---
{
    let EmbedBuilder = null;
    try { ({ EmbedBuilder } = require('discord.js')); } catch { /* discord.js がない環境ではスキップ */ }
    if (EmbedBuilder) {
        const embed = new EmbedBuilder().setTitle('t');
        assert.strictEqual(addTipToEmbed(embed, 'summarize', 'seed9'), true);
        const json = embed.toJSON();
        assert.strictEqual(json.fields.length, 1);
        assert.strictEqual(json.fields[0].name, TIP_FIELD_NAME);
        assert.strictEqual(addTipToEmbed(embed, 'summarize', 'seed9'), false);
    }
}

// --- applyTipsToPayload：先頭Embedだけに付く／文字列やEmbedなしは無事 ---
{
    const payload = { embeds: [{ title: '1' }, { title: '2' }] };
    applyTipsToPayload(payload, 'dice', 'seed');
    assert.strictEqual(payload.embeds[0].fields.length, 1);
    assert.strictEqual(payload.embeds[1].fields, undefined);

    applyTipsToPayload('ただの文字列', 'dice', 'seed'); // 例外にならない
    applyTipsToPayload({ content: 'embedなし' }, 'dice', 'seed');
    applyTipsToPayload(null, 'dice', 'seed');
    applyTipsToPayload(undefined, 'dice', 'seed');
}

// --- wrapInteraction：返信メソッドがラップされ、元の戻り値が返る ---
{
    const calls = [];
    const interaction = {
        commandName: 'uyuyu-gacha',
        id: '987654321',
        async reply(options) { calls.push(['reply', options]); return 'replied'; },
        async editReply(options) { calls.push(['editReply', options]); return 'edited'; },
        async followUp(options) { calls.push(['followUp', options]); return 'followed'; },
    };
    wrapInteraction(interaction);
    wrapInteraction(interaction); // 二重ラップ防止

    (async () => {
        const r = await interaction.reply({ embeds: [{ title: 'gacha' }] });
        assert.strictEqual(r, 'replied');
        assert.strictEqual(calls[0][1].embeds[0].fields[0].name, TIP_FIELD_NAME);

        // 文字列ペイロードはそのまま通る
        const r2 = await interaction.followUp('hello');
        assert.strictEqual(r2, 'followed');
        assert.strictEqual(calls[1][1], 'hello');

        console.log('test-tips: all ok');
    })().catch((e) => { console.error(e); process.exit(1); });
}
