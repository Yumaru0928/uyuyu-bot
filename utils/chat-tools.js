// chat-tools.js
// /chat と返信チャットで使う、Bot 側で実行する道具（Gemini の function calling）。
// ・get_weather: Open-Meteo（キー不要）で地名から天気予報を取る
// ・search_web: Tavily で Web 検索する（環境変数 TAVILY_API_KEY が必要。無ければ道具自体を出さない）
// 道具の実行に失敗しても例外は投げず、モデルへ { error } を返して通常回答に落とす。
const FETCH_TIMEOUT_MS = 8000;

// ---------- 共通 fetch（タイムアウト付き） ----------
// エラーメッセージにホスト名を含める（どの API が制限されたかログで分かるように）
function urlHost(url) {
    try { return new URL(url).host; } catch { return 'unknown-host'; }
}

// 429 / 503 は共有 IP だと一過性に出るため、少し待って最大2回まで再試行する
async function fetchJson(url, options = {}) {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) await new Promise(resolve => setTimeout(resolve, 700 * attempt));
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        try {
            const response = await fetch(url, { ...options, signal: controller.signal });
            if (!response.ok) throw new Error(`HTTP ${response.status} (${urlHost(url)})`);
            return await response.json();
        } catch (error) {
            lastError = error;
            if (!/HTTP (429|503)/.test(error.message)) throw error;
        } finally {
            clearTimeout(timer);
        }
    }
    throw lastError;
}

// ---------- get_weather（Open-Meteo） ----------
// WMO weather code → 日本語
const WEATHER_CODE_TEXT = {
    0: '晴れ', 1: 'ほぼ晴れ', 2: '晴れ時々曇り', 3: '曇り',
    45: '霧', 48: '霧（着氷性）',
    51: '霧雨（弱い）', 53: '霧雨', 55: '霧雨（強い）', 56: '着氷性の霧雨（弱い）', 57: '着氷性の霧雨',
    61: '雨（弱い）', 63: '雨', 65: '雨（強い）', 66: '着氷性の雨（弱い）', 67: '着氷性の雨',
    71: '雪（弱い）', 73: '雪', 75: '雪（強い）', 77: '雪あられ',
    80: 'にわか雨（弱い）', 81: 'にわか雨', 82: 'にわか雨（強い）',
    85: 'にわか雪（弱い）', 86: 'にわか雪（強い）',
    95: '雷雨', 96: '雷雨と雹（弱い）', 99: '雷雨と雹'
};

function weatherCodeToText(code) {
    return WEATHER_CODE_TEXT[code] ?? `天気コード${code}`;
}

// 座標解決の結果から「場所」ラベルを作る
function placeLabel(geo) {
    const region = [geo.admin1, geo.country].filter(Boolean).join('、');
    return region ? `${geo.name}（${region}）` : String(geo.name);
}

// Open-Meteo の応答を、モデルへ返すコンパクトな形に整える（純粋関数・テスト対象）
function formatWeatherResult(geo, forecast, day = 'today') {
    const place = placeLabel(geo);
    const current = forecast.current ? {
        状況: weatherCodeToText(forecast.current.weather_code),
        気温: `${forecast.current.temperature_2m}℃`,
        体感気温: `${forecast.current.apparent_temperature}℃`,
        湿度: `${forecast.current.relative_humidity_2m}%`,
        風速: `${forecast.current.wind_speed_10m}km/h`
    } : null;

    const daily = forecast.daily;
    const dayCount = !daily ? 0 : day === 'week' ? daily.time.length : day === 'tomorrow' ? 2 : 1;
    const days = [];
    for (let i = 0; i < dayCount && i < (daily?.time.length ?? 0); i++) {
        days.push({
            日付: daily.time[i],
            天気: weatherCodeToText(daily.weather_code[i]),
            最高気温: `${daily.temperature_2m_max[i]}℃`,
            最低気温: `${daily.temperature_2m_min[i]}℃`,
            降水確率: daily.precipitation_probability_max?.[i] == null ? '不明' : `最大${daily.precipitation_probability_max[i]}%`
        });
    }
    return { 場所: place, 現在: current, 日別: days };
}

// 候補から最適な場所を選ぶ（純粋関数・テスト対象）。
// 日本語の地名なら日本の候補を優先し、あとは人口が多い順
// （「福岡」「横浜」など、同名の小さな地名より主要都市を取るため）
function pickBestPlace(results, preferJapan) {
    if (!Array.isArray(results) || !results.length) return null;
    let pool = results;
    if (preferJapan) {
        const jp = results.filter(r => r.country_code === 'JP');
        if (jp.length) pool = jp;
    }
    return [...pool].sort((a, b) => (b.population || 0) - (a.population || 0))[0];
}

// 地名→座標。Open-Meteo の検索は名前の完全一致寄りで、「東京」だと東京都が、
// 「横浜」だと横浜市でなく同名の小さな町がヒットする。そのため 市・都・府・県 を
// 補った候補もまとめて集め、人口が最大のものを採用する
async function geocode(location) {
    // 「京都」のように末尾の字だけで接尾辞判定はできないため、常に候補を全部試す
    const variants = [location, `${location}市`, `${location}都`, `${location}府`, `${location}県`];
    const preferJapan = /[぀-ヿ一-鿿]/.test(location);
    const merged = new Map();
    for (const variant of variants) {
        let json;
        try {
            const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(variant)}&count=10&language=ja&format=json`;
            json = await fetchJson(url);
        } catch {
            break; // Open-Meteo 側の制限など。候補が無ければ下の代替検索へ
        }
        for (const result of json?.results || []) merged.set(result.id, result);
        // 主要都市（人口10万以上）が見つかれば、残りの候補検索は打ち切る
        const best = pickBestPlace([...merged.values()], preferJapan);
        if (best && (best.population || 0) >= 100000) return best;
    }
    const best = pickBestPlace([...merged.values()], preferJapan);
    if (best) return best;
    // Open-Meteo で引けなかった日本の地名は、国土地理院の住所検索で代替する
    if (preferJapan) {
        try { return await geocodeByGsi(location); } catch { return null; }
    }
    return null;
}

// 国土地理院 住所検索 API（キー不要）で地名→座標。日本の地名専用の代替
async function geocodeByGsi(location) {
    const url = `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(location)}`;
    const json = await fetchJson(url);
    const first = Array.isArray(json) ? json[0] : null;
    const coordinates = first?.geometry?.coordinates;
    if (!coordinates) return null;
    const title = String(first.properties?.title || location);
    // 住所表記は長いので、市・区・町・村までで切る
    const shortName = title.replace(/(市|区|町|村).*$/, '$1');
    return { name: shortName, admin1: '', country: '日本', latitude: coordinates[1], longitude: coordinates[0] };
}

async function getWeather(args) {
    const location = String(args?.location || '').trim();
    if (!location) return { response: { error: '場所が指定されていません' }, sources: [] };
    const day = ['today', 'tomorrow', 'week'].includes(args?.day) ? args.day : 'today';

    const geo = await geocode(location);
    if (!geo) return { response: { error: `「${location}」という場所が見つかりませんでした` }, sources: [] };

    const forecastDays = day === 'week' ? 7 : 3;
    const params = new URLSearchParams({
        latitude: String(geo.latitude),
        longitude: String(geo.longitude),
        current: 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m',
        daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
        timezone: 'auto',
        forecast_days: String(forecastDays)
    });
    try {
        const forecast = await fetchJson(`https://api.open-meteo.com/v1/forecast?${params}`);
        return {
            response: formatWeatherResult(geo, forecast, day),
            // Open-Meteo のデータは CC BY 4.0 のため出典クレジットを出す
            sources: [{ title: '天気データ: Open-Meteo', uri: 'https://open-meteo.com/' }]
        };
    } catch (error) {
        // Open-Meteo は共有 IP だと 429 になりやすい（Render 実績あり）。wttr.in で代替する
        console.info(`[chat-tools] Open-Meteo の予報に失敗したため wttr.in で代替します: ${error.message}`);
        const wttr = await fetchJson(
            `https://wttr.in/${geo.latitude},${geo.longitude}?format=j1`,
            { headers: { 'User-Agent': 'uyuyu-bot weather tool (https://uyuyu-bot.onrender.com/)' } }
        );
        return {
            response: formatWttrResult(geo, wttr, day),
            sources: [{ title: '天気データ: wttr.in', uri: 'https://wttr.in/' }]
        };
    }
}

// wttr.in の天気説明（英語）→ 日本語。無いものは英語のままモデルに渡す
const WTTR_DESC_JA = {
    'Sunny': '晴れ', 'Clear': '快晴', 'Partly cloudy': '晴れ時々曇り',
    'Cloudy': '曇り', 'Overcast': '曇り（本曇り）', 'Mist': '霧', 'Fog': '霧',
    'Patchy rain possible': '雨の可能性あり', 'Light rain': '小雨', 'Light drizzle': '霧雨',
    'Patchy light rain': '小雨（所により）', 'Patchy light drizzle': '霧雨（所により）',
    'Moderate rain': '雨', 'Moderate rain at times': '時々雨', 'Heavy rain': '大雨', 'Heavy rain at times': '時々大雨',
    'Light rain shower': '弱いにわか雨', 'Moderate or heavy rain shower': 'にわか雨', 'Torrential rain shower': '激しいにわか雨',
    'Light snow': '小雪', 'Patchy light snow': '小雪（所により）', 'Moderate snow': '雪', 'Heavy snow': '大雪',
    'Blizzard': '吹雪', 'Light snow showers': '弱いにわか雪', 'Moderate or heavy snow showers': 'にわか雪',
    'Thundery outbreaks possible': '雷雨の可能性あり', 'Patchy light rain with thunder': '弱い雷雨',
    'Moderate or heavy rain with thunder': '雷雨', 'Patchy light snow with thunder': '雷を伴う小雪',
    'Freezing fog': '着氷性の霧', 'Light freezing rain': '着氷性の雨（弱い）', 'Ice pellets': '凍雨'
};

function wttrDescToJa(desc) {
    return WTTR_DESC_JA[desc] ?? desc;
}

// wttr.in（format=j1）の応答を、Open-Meteo と同じ形に整える（純粋関数・テスト対象）
function formatWttrResult(geo, json, day = 'today') {
    const cc = json?.current_condition?.[0];
    const current = cc ? {
        状況: wttrDescToJa(cc.weatherDesc?.[0]?.value || ''),
        気温: `${cc.temp_C}℃`,
        体感気温: `${cc.FeelsLikeC}℃`,
        湿度: `${cc.humidity}%`,
        風速: `${cc.windspeedKmph}km/h`
    } : null;

    const allDays = Array.isArray(json?.weather) ? json.weather : [];
    const dayCount = day === 'week' ? allDays.length : day === 'tomorrow' ? 2 : 1;
    const days = allDays.slice(0, dayCount).map(d => {
        const hourly = Array.isArray(d.hourly) ? d.hourly : [];
        const mid = hourly[Math.min(4, Math.max(0, hourly.length - 1))];
        const rains = hourly.map(h => Number(h.chanceofrain)).filter(n => Number.isFinite(n));
        return {
            日付: d.date,
            天気: wttrDescToJa(mid?.weatherDesc?.[0]?.value || ''),
            最高気温: `${d.maxtempC}℃`,
            最低気温: `${d.mintempC}℃`,
            降水確率: rains.length ? `最大${Math.max(...rains)}%` : '不明'
        };
    });
    return { 場所: placeLabel(geo), 現在: current, 日別: days };
}

// ---------- search_web（Tavily） ----------
function tavilyApiKey() {
    return process.env.TAVILY_API_KEY || null;
}

// Tavily の応答を、モデルへ返す形と出典リストに整える（純粋関数・テスト対象）
function formatSearchResults(json, maxResults = 5) {
    const results = Array.isArray(json?.results) ? json.results : [];
    const items = results.slice(0, maxResults).map(r => ({
        title: r.title || '',
        url: r.url || '',
        snippet: String(r.content || '').slice(0, 300)
    })).filter(r => r.url);
    return {
        response: { results: items },
        sources: items.map(r => ({ title: r.title || r.url, uri: r.url }))
    };
}

async function searchWeb(args) {
    const query = String(args?.query || '').trim();
    if (!query) return { response: { error: '検索クエリが指定されていません' }, sources: [] };
    const key = tavilyApiKey();
    if (!key) return { response: { error: 'Web検索は現在利用できません' }, sources: [] };
    const topic = args?.topic === 'news' ? 'news' : 'general';

    const json = await fetchJson('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
            query,
            topic,
            search_depth: 'basic',
            max_results: 5,
            include_answer: false,
            include_raw_content: false
        })
    });
    return formatSearchResults(json);
}

// ---------- 道具の宣言と実行 ----------
const TOOL_DECLARATIONS = [
    {
        name: 'get_weather',
        description: '指定した場所の天気予報を調べます。現在の天気と、今日・明日・今週の予報（天気、最高/最低気温、降水確率）が分かります。天気に関する質問では、推測せず必ずこの道具を使ってください。',
        parametersJsonSchema: {
            type: 'object',
            properties: {
                location: { type: 'string', description: '地名（例: 東京、大阪市、札幌）' },
                day: { type: 'string', enum: ['today', 'tomorrow', 'week'], description: 'いつの予報か。省略時は today' }
            },
            required: ['location']
        }
    },
    {
        name: 'search_web',
        description: 'Webを検索して最新の情報を調べます。ニュース、最近の出来事、知識にない・変わりうる情報について聞かれたときに使ってください。',
        parametersJsonSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: '検索クエリ' },
                topic: { type: 'string', enum: ['general', 'news'], description: 'ニュース系の話題なら news。省略時は general' }
            },
            required: ['query']
        }
    }
];

// 今使える道具の宣言を返す。TAVILY_API_KEY が無ければ search_web は出さない
function getToolDeclarations() {
    return TOOL_DECLARATIONS.filter(d => d.name !== 'search_web' || tavilyApiKey());
}

// config.tools に入れる形
function buildFunctionTools() {
    const declarations = getToolDeclarations();
    return declarations.length ? [{ functionDeclarations: declarations }] : [];
}

const TOOL_HANDLERS = { get_weather: getWeather, search_web: searchWeb };

/**
 * モデルからの道具呼び出しを1件実行する。失敗しても例外は投げず、
 * モデルへ返す { error } と出典リストを返す。
 * @returns {Promise<{response: object, sources: {title: string, uri: string}[]}>}
 */
async function executeToolCall(name, args) {
    const handler = TOOL_HANDLERS[name];
    if (!handler) return { response: { error: `未知の道具です: ${name}` }, sources: [] };
    try {
        return await handler(args || {});
    } catch (error) {
        console.warn(`[chat-tools] 道具 ${name} の実行に失敗しました:`, error.message);
        return { response: { error: '情報を取得できませんでした' }, sources: [] };
    }
}

// 道具の実行結果から「🔎 参考」フッターを作る。無ければ空文字
function toolSourcesFooter(sourceRuns, max = 3) {
    const seen = new Set();
    const lines = [];
    for (const sources of sourceRuns || []) {
        for (const source of sources || []) {
            if (!source?.uri || seen.has(source.uri)) continue;
            seen.add(source.uri);
            const title = String(source.title || source.uri).replace(/[\[\]]/g, '');
            lines.push(`- [${title}](${source.uri})`);
            if (lines.length >= max) break;
        }
        if (lines.length >= max) break;
    }
    return lines.length ? `\n\n🔎 参考\n${lines.join('\n')}` : '';
}

module.exports = {
    weatherCodeToText,
    pickBestPlace,
    formatWeatherResult,
    formatWttrResult,
    formatSearchResults,
    getToolDeclarations,
    buildFunctionTools,
    executeToolCall,
    toolSourcesFooter
};
