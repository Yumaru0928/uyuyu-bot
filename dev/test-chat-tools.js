'use strict';

// チャットの道具（utils/chat-tools.js）の検証。
// ・WMO 天気コードの日本語変換
// ・Open-Meteo / Tavily の応答整形（fixture）
// ・TAVILY_API_KEY が無いときは search_web を道具に出さない
// ・出典フッターの整形（重複除去・最大3件）

const assert = require('node:assert');
const {
  weatherCodeToText,
  pickBestPlace,
  formatWeatherResult,
  formatWttrResult,
  formatSearchResults,
  getToolDeclarations,
  executeToolCall,
  toolSourcesFooter
} = require('../utils/chat-tools.js');

let passed = 0;
function ok(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      console.log(`  ✓ ${name}`);
    });
}

const GEO = { name: '東京', admin1: '東京都', country: '日本', latitude: 35.6895, longitude: 139.6917 };
const FORECAST = {
  current: { temperature_2m: 12.3, relative_humidity_2m: 55, apparent_temperature: 10.1, weather_code: 3, wind_speed_10m: 8.2 },
  daily: {
    time: ['2026-12-09', '2026-12-10', '2026-12-11'],
    weather_code: [61, 0, 2],
    temperature_2m_max: [13, 15, 14],
    temperature_2m_min: [5, 6, 4],
    precipitation_probability_max: [80, 10, 20]
  }
};

async function main() {
  await ok('weatherCodeToText は代表的なコードを日本語にする', () => {
    assert.strictEqual(weatherCodeToText(0), '晴れ');
    assert.strictEqual(weatherCodeToText(3), '曇り');
    assert.strictEqual(weatherCodeToText(61), '雨（弱い）');
    assert.strictEqual(weatherCodeToText(95), '雷雨');
    assert.strictEqual(weatherCodeToText(999), '天気コード999');
  });

  await ok('pickBestPlace は日本の候補を優先し、人口の多い主要都市を選ぶ', () => {
    const candidates = [
      { name: '福岡', country_code: 'JP', population: 3000, latitude: 35.87, longitude: 139.54 },
      { name: '福岡市', country_code: 'JP', population: 1600000, latitude: 33.59, longitude: 130.40 },
      { name: 'Fukuoka', country_code: 'US', population: 9999999 }
    ];
    const best = pickBestPlace(candidates, true);
    assert.strictEqual(best.name, '福岡市');
    assert.strictEqual(pickBestPlace([], true), null);
    assert.strictEqual(pickBestPlace(null, true), null);
  });

  await ok('formatWeatherResult は場所・現在・日別を整形し、day で日数が変わる', () => {
    const today = formatWeatherResult(GEO, FORECAST, 'today');
    assert.strictEqual(today.場所, '東京（東京都、日本）');
    assert.strictEqual(today.現在.状況, '曇り');
    assert.strictEqual(today.現在.気温, '12.3℃');
    assert.strictEqual(today.日別.length, 1);
    assert.strictEqual(today.日別[0].天気, '雨（弱い）');
    assert.strictEqual(today.日別[0].降水確率, '最大80%');

    assert.strictEqual(formatWeatherResult(GEO, FORECAST, 'tomorrow').日別.length, 2);
    assert.strictEqual(formatWeatherResult(GEO, FORECAST, 'week').日別.length, 3);
  });

  await ok('formatWttrResult は wttr.in の応答を Open-Meteo と同じ形に整える', () => {
    const wttr = {
      current_condition: [{ temp_C: '11', FeelsLikeC: '9', humidity: '60', weatherDesc: [{ value: 'Partly cloudy' }], windspeedKmph: '13' }],
      weather: [
        { date: '2026-12-09', maxtempC: '13', mintempC: '5', hourly: [
          { chanceofrain: '10', weatherDesc: [{ value: 'Sunny' }] },
          { chanceofrain: '80', weatherDesc: [{ value: 'Light rain' }] }
        ] },
        { date: '2026-12-10', maxtempC: '15', mintempC: '6', hourly: [
          { chanceofrain: '20', weatherDesc: [{ value: 'Cloudy' }] }
        ] }
      ]
    };
    const today = formatWttrResult(GEO, wttr, 'today');
    assert.strictEqual(today.場所, '東京（東京都、日本）');
    assert.strictEqual(today.現在.状況, '晴れ時々曇り');
    assert.strictEqual(today.現在.気温, '11℃');
    assert.strictEqual(today.日別.length, 1);
    assert.strictEqual(today.日別[0].天気, '小雨');
    assert.strictEqual(today.日別[0].降水確率, '最大80%');
    assert.strictEqual(formatWttrResult(GEO, wttr, 'tomorrow').日別.length, 2);
  });

  await ok('formatSearchResults は最大5件に絞り、抜粋を300字で切る', () => {
    const json = {
      results: Array.from({ length: 7 }, (_, i) => ({
        title: `記事${i}`,
        url: `https://example.com/${i}`,
        content: 'あ'.repeat(400)
      }))
    };
    const { response, sources } = formatSearchResults(json);
    assert.strictEqual(response.results.length, 5);
    assert.strictEqual(response.results[0].snippet.length, 300);
    assert.strictEqual(sources.length, 5);
    assert.strictEqual(sources[0].uri, 'https://example.com/0');
  });

  await ok('getToolDeclarations は TAVILY_API_KEY が無いとき search_web を出さない', () => {
    const saved = process.env.TAVILY_API_KEY;
    try {
      delete process.env.TAVILY_API_KEY;
      assert.deepStrictEqual(getToolDeclarations().map(d => d.name), ['get_weather']);
      process.env.TAVILY_API_KEY = 'test-key';
      assert.deepStrictEqual(getToolDeclarations().map(d => d.name), ['get_weather', 'search_web']);
    } finally {
      if (saved === undefined) delete process.env.TAVILY_API_KEY;
      else process.env.TAVILY_API_KEY = saved;
    }
  });

  await ok('executeToolCall は未知の道具でも例外を投げず error を返す', async () => {
    const { response, sources } = await executeToolCall('no_such_tool', {});
    assert.ok(response.error);
    assert.deepStrictEqual(sources, []);
  });

  await ok('get_weather は 429 を2回受けても再試行して成功する（fetch スタブ）', async () => {
    const originalFetch = global.fetch;
    let geoCalls = 0;
    global.fetch = async (url) => {
      const u = String(url);
      if (u.includes('geocoding-api.open-meteo.com')) {
        geoCalls++;
        if (geoCalls <= 2) return { ok: false, status: 429, json: async () => ({}) };
        return {
          ok: true, status: 200,
          json: async () => ({ results: [{ id: 1, name: '東京都', admin1: '東京都', country: '日本', country_code: 'JP', population: 9000000, latitude: 35.6895, longitude: 139.6917 }] })
        };
      }
      return { ok: true, status: 200, json: async () => FORECAST };
    };
    try {
      const { response, sources } = await executeToolCall('get_weather', { location: '東京' });
      assert.strictEqual(response.場所, '東京都（東京都、日本）');
      assert.strictEqual(sources.length, 1);
    } finally {
      global.fetch = originalFetch;
    }
  });

  await ok('get_weather は Open-Meteo で引けない地名を国土地理院で代替する（fetch スタブ）', async () => {
    const originalFetch = global.fetch;
    global.fetch = async (url) => {
      const u = String(url);
      if (u.includes('geocoding-api.open-meteo.com')) {
        return { ok: true, status: 200, json: async () => ({}) };
      }
      if (u.includes('msearch.gsi.go.jp')) {
        return {
          ok: true, status: 200,
          json: async () => ([{ geometry: { coordinates: [139.4756, 35.7022], type: 'Point' }, properties: { title: '東京都国分寺市本町三丁目' } }])
        };
      }
      return { ok: true, status: 200, json: async () => FORECAST };
    };
    try {
      const { response } = await executeToolCall('get_weather', { location: '国分寺' });
      assert.strictEqual(response.場所, '東京都国分寺市（日本）');
    } finally {
      global.fetch = originalFetch;
    }
  });

  await ok('toolSourcesFooter は重複を除いて最大3件、無ければ空文字', () => {
    assert.strictEqual(toolSourcesFooter([]), '');
    const footer = toolSourcesFooter([
      [{ title: '天気データ: Open-Meteo', uri: 'https://open-meteo.com/' }],
      [
        { title: '記事A', uri: 'https://example.com/a' },
        { title: '記事A（重複）', uri: 'https://example.com/a' },
        { title: '記事B', uri: 'https://example.com/b' },
        { title: '記事C', uri: 'https://example.com/c' }
      ]
    ]);
    assert.ok(footer.startsWith('\n\n🔎 参考\n'));
    assert.ok(footer.includes('- [天気データ: Open-Meteo](https://open-meteo.com/)'));
    assert.ok(footer.includes('- [記事A](https://example.com/a)'));
    assert.ok(!footer.includes('記事C'));
  });

  console.log(`\ntest-chat-tools: ${passed} 件すべて成功`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
