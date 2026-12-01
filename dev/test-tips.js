#!/usr/bin/env node
'use strict';

// コマンド返信Embedへの💡Tips自動付与（utils/tips.js）のテスト。 node dev/test-tips.js

const assert = require('node:assert');

const { TIPS, GLOBAL_TIPS, FLAVOR_TIPS, NEW_FEATURES, activeNewFeatures, TIP_MARKER, pickTip, addTipToEmbed, applyTipsToPayload, wrapInteraction } = require('../utils/tips.js');

// --- pickTip：同じseedでは決定的 ---
{
    const a = pickTip('uyuyu-gacha', '1234567890');
    const b = pickTip('uyuyu-gacha', '1234567890');
    assert.strictEqual(a, b);
}

// --- pickTip：全コマンドで最低1つ返り、いずれかのプールから選ばれる ---
{
    const all = new Set([...Object.values(TIPS).flat(), ...GLOBAL_TIPS, ...FLAVOR_TIPS, ...activeNewFeatures()]);
    for (const name of Object.keys(TIPS)) {
        const tip = pickTip(name, 'seed-' + name);
        assert.ok(typeof tip === 'string' && tip.length > 0, `${name} のTipsが空でない`);
        assert.ok(all.has(tip), `${name} のTipがいずれかのプールに含まれる`);
    }
    // 未知のコマンドでも何か返る
    assert.ok(all.has(pickTip('no-such-command', 'x')));
}

// --- activeNewFeatures：最新の追加日から2週間以内だけが対象 ---
{
    const active = activeNewFeatures();
    assert.ok(active.length > 0, '新機能プールが空でない');
    assert.ok(active.every((t) => t.startsWith('【新機能】')));
    // 現在の登録分はすべて最新日(2026-11-30)から2週間以内
    assert.strictEqual(active.length, NEW_FEATURES.length);
    const DAY = 24 * 60 * 60 * 1000;
    const latest = Math.max(...NEW_FEATURES.map((f) => Date.parse(f.date + 'T00:00:00Z')));
    for (const f of NEW_FEATURES) {
        assert.ok(latest - Date.parse(f.date + 'T00:00:00Z') <= 14 * DAY, `${f.date} が2週間以内`);
    }
}

// --- pickTip：seedを変えると実用・新機能・紹介・ネタの各プールから出る（配分の確認） ---
{
    const fresh = activeNewFeatures();
    const seen = { own: 0, fresh: 0, global: 0, flavor: 0 };
    for (let i = 0; i < 400; i++) {
        const tip = pickTip('uyuyu-gacha', 'seed-' + i);
        if (TIPS['uyuyu-gacha'].includes(tip)) seen.own++;
        else if (fresh.includes(tip)) seen.fresh++;
        else if (GLOBAL_TIPS.includes(tip)) seen.global++;
        else if (FLAVOR_TIPS.includes(tip)) seen.flavor++;
    }
    assert.ok(seen.own > 0, '自コマンドのTipsも出る');
    assert.ok(seen.fresh > 0, '新機能も出る');
    assert.ok(seen.global > 0, '他機能紹介も出る');
    assert.ok(seen.flavor > 0, 'ネタも出る');
    assert.ok(seen.flavor > seen.own, 'ネタが実用より多い配分になっている');
}

// --- addTipToEmbed：プレーンオブジェクト（フッターなし→新規、あり→追記） ---
{
    const embed = { title: 'test' };
    assert.strictEqual(addTipToEmbed(embed, 'rank', 'seed1'), true);
    assert.ok(embed.footer.text.startsWith(TIP_MARKER));
    // 2回目は付与済みなので足さない
    assert.strictEqual(addTipToEmbed(embed, 'rank', 'seed1'), false);

    const withFooter = { title: 't', footer: { text: '既存のフッター' } };
    assert.strictEqual(addTipToEmbed(withFooter, 'rank', 'seed1'), true);
    assert.ok(withFooter.footer.text.startsWith('既存のフッター\n' + TIP_MARKER));

    assert.strictEqual(addTipToEmbed(null, 'rank', 's'), false);
    assert.strictEqual(addTipToEmbed('string', 'rank', 's'), false);
}

// --- addTipToEmbed：EmbedBuilder ---
{
    let EmbedBuilder = null;
    try { ({ EmbedBuilder } = require('discord.js')); } catch { /* discord.js がない環境ではスキップ */ }
    if (EmbedBuilder) {
        const embed = new EmbedBuilder().setTitle('t').setFooter({ text: '元のフッター' });
        assert.strictEqual(addTipToEmbed(embed, 'summarize', 'seed9'), true);
        const json = embed.toJSON();
        assert.ok(json.footer.text.startsWith('元のフッター\n' + TIP_MARKER));
        assert.strictEqual(addTipToEmbed(embed, 'summarize', 'seed9'), false);
    }
}

// --- applyTipsToPayload：先頭Embedだけに付く／文字列やEmbedなしは無事 ---
{
    const payload = { embeds: [{ title: '1' }, { title: '2' }] };
    applyTipsToPayload(payload, 'dice', 'seed');
    assert.ok(payload.embeds[0].footer.text.startsWith(TIP_MARKER));
    assert.strictEqual(payload.embeds[1].footer, undefined);

    applyTipsToPayload('ただの文字列', 'dice', 'seed'); // 例外にならない
    applyTipsToPayload({ content: 'embedなし' }, 'dice', 'seed');
    applyTipsToPayload(null, 'dice', 'seed');
    applyTipsToPayload(undefined, 'dice', 'seed');
}

// --- ブースト（一時的）：対象サーバーでは disable-auto-react-server 関連が多めに出る ---
{
    const { BOOST_GUILD_ID, BOOST_COMMAND, boostPool } = require('../utils/tips.js');
    const pool = new Set(boostPool());
    assert.ok(pool.size > 0, 'ブーストプールが空でない');
    for (const t of pool) assert.ok(t.includes(BOOST_COMMAND) || (TIPS[BOOST_COMMAND] || []).includes(t), 'ブーストプールは関連Tipsだけ');

    const N = 2000;
    let boosted = 0;
    let normal = 0;
    for (let i = 0; i < N; i++) {
        const seed = String(100000000000000000 + i);
        if (pool.has(pickTip('uyuyu-gacha', seed, BOOST_GUILD_ID))) boosted++;
        if (pool.has(pickTip('uyuyu-gacha', seed, '999999999999999999'))) normal++;
        // guildId なしは従来どおり（例外なく返る）
        assert.ok(pickTip('uyuyu-gacha', seed).length > 0);
    }
    assert.ok(boosted / N > 0.5, `ブースト時の関連Tips出現率が高い (${boosted}/${N})`);
    assert.ok(normal / N < 0.3, `通常時の関連Tips出現率は高くない (${normal}/${N})`);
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
        assert.ok(calls[0][1].embeds[0].footer.text.startsWith(TIP_MARKER));

        // 文字列ペイロードはそのまま通る
        const r2 = await interaction.followUp('hello');
        assert.strictEqual(r2, 'followed');
        assert.strictEqual(calls[1][1], 'hello');

        console.log('test-tips: all ok');
    })().catch((e) => { console.error(e); process.exit(1); });
}
