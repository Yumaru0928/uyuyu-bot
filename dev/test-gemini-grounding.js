'use strict';

// Google 検索グラウンディング（utils/gemini.js）の検証。
// ・config に検索ツールが付く／付かないが切り替えられる
// ・グラウンディング起因のエラーだけを「検索なしで再試行すべき」と判定する
// ・出典フッターは重複を除いて最大3件まで、無ければ空文字

const assert = require('node:assert');
const {
  buildChatConfig,
  toContentArray,
  isGroundingError,
  shouldRetryWithoutSearch,
  shouldRetryWithoutTools,
  groundingSourcesFooter
} = require('../utils/gemini.js');

let passed = 0;
function ok(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      console.log(`  ✓ ${name}`);
    });
}

async function main() {
  await ok('buildChatConfig(true) は systemInstruction（現在日時つき）と道具を含む', () => {
    const config = buildChatConfig(true);
    assert.ok(typeof config.systemInstruction === 'string' && config.systemInstruction.length > 0);
    assert.ok(config.systemInstruction.includes('現在日時'));
    assert.ok(Array.isArray(config.tools));
    const names = config.tools.flatMap(t => (t.functionDeclarations || []).map(d => d.name));
    assert.ok(names.includes('get_weather'));
  });

  await ok('buildChatConfig(false) は tools を含まない', () => {
    const config = buildChatConfig(false);
    assert.ok(!('tools' in config));
  });

  await ok('isGroundingError は tool/search/grounding を含む 400 だけ true', () => {
    assert.strictEqual(isGroundingError({ status: 400, message: 'Tool use is not supported' }), true);
    assert.strictEqual(isGroundingError({ status: 400, message: 'google_search grounding is unavailable' }), true);
    assert.strictEqual(isGroundingError({ status: 400, message: 'Invalid JSON payload received' }), false);
    assert.strictEqual(isGroundingError({ status: 429, message: 'tool quota exceeded' }), false);
    assert.strictEqual(isGroundingError(null), false);
    assert.strictEqual(isGroundingError(new Error('boom')), false);
  });

  await ok('shouldRetryWithoutSearch は検索枠の 429 等でも true、モデル不在や認証では false', () => {
    assert.strictEqual(shouldRetryWithoutSearch({ status: 400, message: 'Tool use is not supported' }), true);
    assert.strictEqual(shouldRetryWithoutSearch({ status: 429, message: 'Resource exhausted' }), true);
    assert.strictEqual(shouldRetryWithoutSearch({ status: 503, message: 'Service unavailable' }), true);
    assert.strictEqual(shouldRetryWithoutSearch({ status: 400, message: 'Grounding quota exceeded' }), true);
    assert.strictEqual(shouldRetryWithoutSearch({ status: 404, message: 'Model not found' }), false);
    assert.strictEqual(shouldRetryWithoutSearch({ status: 401, message: 'Invalid API key' }), false);
    assert.strictEqual(shouldRetryWithoutSearch({ status: 400, message: 'Invalid JSON payload received' }), false);
    assert.strictEqual(shouldRetryWithoutSearch(null), false);
  });

  await ok('toContentArray は素の Part 配列を user の Content に包む（Mixing 対策）', () => {
    const parts = [{ text: 'こんにちは' }, { inlineData: { mimeType: 'image/png', data: 'xx' } }];
    assert.deepStrictEqual(toContentArray(parts), [{ role: 'user', parts }]);
    const contents = [{ role: 'user', parts: [{ text: 'a' }] }, { role: 'model', parts: [{ text: 'b' }] }];
    assert.deepStrictEqual(toContentArray(contents), contents);
    assert.deepStrictEqual(toContentArray('文字列'), [{ role: 'user', parts: [{ text: '文字列' }] }]);
  });

  await ok('shouldRetryWithoutTools は function calling 起因の 400 でも true', () => {
    assert.strictEqual(shouldRetryWithoutTools({ status: 400, message: 'Function calling is not supported' }), true);
    assert.strictEqual(shouldRetryWithoutTools({ status: 400, message: 'Invalid tool definition' }), true);
    assert.strictEqual(shouldRetryWithoutTools({ status: 400, message: 'Invalid JSON payload received' }), false);
    assert.strictEqual(shouldRetryWithoutTools({ status: 404, message: 'Model not found' }), false);
  });

  await ok('groundingSourcesFooter はメタデータが無ければ空文字', () => {
    assert.strictEqual(groundingSourcesFooter(null), '');
    assert.strictEqual(groundingSourcesFooter({}), '');
    assert.strictEqual(groundingSourcesFooter({ candidates: [{ groundingMetadata: {} }] }), '');
  });

  await ok('groundingSourcesFooter は重複を除いて最大3件を整形する', () => {
    const response = {
      candidates: [{
        groundingMetadata: {
          groundingChunks: [
            { web: { uri: 'https://example.com/a', title: 'ページA' } },
            { web: { uri: 'https://example.com/a', title: 'ページA（重複）' } },
            { web: { uri: 'https://example.com/b', title: '[速報] ページB' } },
            { web: { uri: 'https://example.com/c', title: 'ページC' } },
            { web: { uri: 'https://example.com/d', title: 'ページD' } },
            { maps: { uri: 'https://example.com/map' } }
          ]
        }
      }]
    };
    const footer = groundingSourcesFooter(response);
    assert.ok(footer.startsWith('\n\n🔎 参考\n'));
    assert.ok(footer.includes('- [ページA](https://example.com/a)'));
    assert.ok(footer.includes('- [速報 ページB](https://example.com/b)')); // 角括弧は除去される
    assert.ok(footer.includes('- [ページC](https://example.com/c)'));
    assert.ok(!footer.includes('example.com/d')); // 4件目は入らない
    assert.ok(!footer.includes('example.com/map')); // web 以外は対象外
  });

  console.log(`\ntest-gemini-grounding: ${passed} 件すべて成功`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
