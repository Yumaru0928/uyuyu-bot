// index.js
const fs = require('node:fs');
const path = require('node:path');
const { Client, Collection, Events, GatewayIntentBits, Partials, MessageFlags, ActivityType } = require('discord.js');

// console.log / console.warn / console.error をDiscordのチャンネルにも転送する（詳細は console-forward.js）
// 他のファイルを読み込む前に差し替えておくと、events や commands の console もすべて対象になる
const consoleForward = require('./utils/console-forward.js');
consoleForward.install();

const deployCommands = require('./utils/deploy-commands.js');
const { updateChannelConfig } = require('./utils/channel-config.js');
const aiMessages = require('./utils/ai-messages.js');
const ratings = require('./utils/rating.js');     // 対戦ゲームのレート
const sessions = require('./utils/sessions.js');  // 進行中の対局（再起動しても続きから遊べるようにする）
const stickyMessages = require('./utils/sticky.js'); // スティッキーメッセージの設定
const rolePanels = require('./utils/role-panel.js'); // ロールパネル（ボタン／ドロップダウン式）の設定と付け外し処理
const tempVcStore = require('./utils/temp-vc.js'); // tempVC（一時ボイスチャンネル）の設定と所有記録
const pendingChallenges = require('./utils/pending-challenges.js'); // 対戦申し込み（再起動をまたいでも応答できるよう保存する）
const challenge = require('./utils/challenge.js'); // 対戦申し込みのボタン処理と期限切れの掃除
const babanukiRecords = require('./utils/babanuki-records.js'); // Web版ババ抜きの勝敗記録（レートなし）
const gachaCollection = require('./utils/gacha-collection.js'); // うゆゆガチャの図鑑（所持記録＋本日の対戦勝利者）
const kifuRecords = require('./utils/kifu-store.js'); // 対戦ゲームの棋譜（30日保管・お気に入り・共有コード）
const mahjongHistory = require('./utils/mahjong-history-store.js'); // 麻雀の対戦履歴（30日保管・お気に入り・共有コード）
const reminders = require('./utils/reminders.js'); // リマインダー（/remind。再起動しても残り、期限が来たら発火する）
const scheduledOwnerDm = require('./utils/scheduled-owner-dm.js'); // 所有者への一斉DMの予約送信（!dmall-at。再起動しても残る）
const rankStats = require('./utils/rank-stats.js'); // 発言数・ボイス滞在時間の集計（/rank）
const notify = require('./utils/notify');

// 分離したWebサーバー（web.js）を読み込む
const app = require('./web.js');

// ===================================================
// ★ Express サーバーの起動（Renderポート開口用）
// ===================================================
const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, () => console.log(`[Web Server] Listening on port ${PORT}`));

// 自宅PC（マイクラサーバー）の常駐スクリプトからのWebSocket接続を受け付ける（/agent）
const agentBridge = require('./utils/agent-bridge.js');
agentBridge.attach(server);

// Web版ババ抜きの対局WebSocket（/play/babanuki/ws）。ログイン確認は web.js が発行するトークンで行う
const babanukiServer = require('./utils/babanuki-server.js');
babanukiServer.attach(server, { verifyToken: app.get('babanukiVerifyToken') });

// Web版 三人麻雀の対局WebSocket（/play/mahjong/ws）。トークン検証はババ抜きと共通
const mahjongServer = require('./utils/mahjong-server.js');
mahjongServer.attach(server, { verifyToken: app.get('babanukiVerifyToken') });

// ===================================================
// ★ ① 先に Discord Client を初期化する（ここが重要！）
// ===================================================
const client = new Client({
    // 使う機能に必要なインテントだけを要求する（特権インテントは MessageContent のみ）
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.DirectMessages,   
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.DirectMessageReactions,
    ],
    partials: [Partials.Message, Partials.Channel],
    // 既定では @everyone / @here / ロールのメンションでは通知しない（ユーザーへの返信メンションは従来どおり）
    allowedMentions: { parse: ['users'], repliedUser: true },
});

// ログを流したいDiscordチャンネルのID（Renderの環境変数 CONSOLE_LOG_CHANNEL_ID があればそちらを優先）
// Botがログインする前の出力も、ログイン後にまとめて送られる
const targetLogChannelId = process.env.CONSOLE_LOG_CHANNEL_ID || '1558496985315672085';
if (!process.env.CONSOLE_LOG_CHANNEL_ID) {
    console.warn('[Console Forward] CONSOLE_LOG_CHANNEL_ID が未設定のため、既定のチャンネルにログを送ります。削除ログと同じチャンネルの場合は、専用のチャンネルを環境変数で指定してください。');
}
consoleForward.attach(client, targetLogChannelId);

// 想定外のエラーでプロセスごと落ちないようにする
client.on(Events.Error, error => console.error('[Client Error]', error));
process.on('unhandledRejection', reason => console.error('[Unhandled Rejection]', reason));
process.on('uncaughtException', error => console.error('[Uncaught Exception]', error));

// Render の再起動・再デプロイ（SIGTERM）の前に、保存待ちの AI メッセージの記録を data ブランチへ書き出す
process.once('SIGTERM', async () => {
    console.log('[Shutdown] SIGTERM を受け取りました。保存待ちの記録を書き出します...');
    await Promise.race([
        Promise.all([
            aiMessages.flush().catch(error => console.error('[Shutdown] 記録の保存に失敗しました:', error)),
            ratings.flush().catch(error => console.error('[Shutdown] レートの保存に失敗しました:', error)),
            sessions.flush().catch(error => console.error('[Shutdown] 対局の保存に失敗しました:', error)),
            pendingChallenges.flush().catch(error => console.error('[Shutdown] 対戦申し込みの保存に失敗しました:', error)),
            babanukiRecords.flush().catch(error => console.error('[Shutdown] ババ抜きの勝敗記録の保存に失敗しました:', error)),
            gachaCollection.flush().catch(error => console.error('[Shutdown] ガチャ図鑑の保存に失敗しました:', error)),
            kifuRecords.flush().catch(error => console.error('[Shutdown] 棋譜の保存に失敗しました:', error)),
            mahjongHistory.flush().catch(error => console.error('[Shutdown] 麻雀の対戦履歴の保存に失敗しました:', error)),
        ]),
        new Promise(resolve => setTimeout(resolve, 10000)),
    ]);
    process.exit(0);
});

// ===================================================
// ★ メモリ使用量の定期ログ（Render のメモリ超過の切り分け用）
//   1 分ごとに process.memoryUsage() とセッション数の目安を残す。
//   「じわじわ増え続けているのか」「一時的に跳ね上がっているのか」を
//   後からログで追えるようにするための計測（対策の前にまず実測する）。
//   2026-11-28 の OOM では、Node 本体の rss が約132MBで平坦なまま
//   最後の記録から約4分で 512MB を超えた。Node の外（子プロセスや
//   ネイティブ確保）で増えた可能性を追えるよう、コンテナ全体の使用量
//   （cgroup）と、急増時のプロセス別内訳も記録する。
// ===================================================
const activity = require('./utils/activity-ring.js'); // 直近の活動記録（メモリ急増ダンプ用）
const tips = require('./utils/tips.js'); // コマンド返信Embedへの💡Tips自動付与
const MEMORY_LOG_INTERVAL_MS = 60 * 1000;
const MEMORY_SPIKE_JUMP_BYTES = 80 * 1024 * 1024; // 1分でこれ以上増えたら内訳を出す
const MEMORY_SPIKE_TOTAL_BYTES = 400 * 1024 * 1024; // コンテナ上限(512MB)への接近警告
let lastMemoryTotalBytes = null;
let lastSpikeLogAt = 0;

// コンテナ全体のメモリ使用量（cgroup）。読めない環境では null。
function readContainerMemoryBytes() {
    const candidates = [
        '/sys/fs/cgroup/memory.current', // cgroup v2
        '/sys/fs/cgroup/memory/memory.usage_in_bytes', // cgroup v1
    ];
    for (const file of candidates) {
        try {
            const value = Number(fs.readFileSync(file, 'utf8').trim());
            if (Number.isFinite(value) && value > 0) return value;
        } catch { /* 次の候補へ */ }
    }
    return null;
}

// /proc からプロセス別の RSS を大きい順に取る（子プロセスの食い過ぎ検出用）。
function topProcessesByRss(limit = 5) {
    const rows = [];
    let pids;
    try {
        pids = fs.readdirSync('/proc').filter(name => /^\d+$/.test(name));
    } catch {
        return rows;
    }
    for (const pid of pids) {
        try {
            const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
            const name = /^Name:\s*(.+)$/m.exec(status)?.[1]?.trim() || '?';
            const rssKb = Number(/^VmRSS:\s*(\d+)\s*kB$/m.exec(status)?.[1] || 0);
            if (rssKb > 0) rows.push({ pid, name, rssBytes: rssKb * 1024 });
        } catch { /* 終了したプロセスは読み飛ばす */ }
    }
    return rows.sort((a, b) => b.rssBytes - a.rssBytes).slice(0, limit);
}

async function countSessions() {
    const store = app.get('sessionStore');
    if (!store) return null;
    if (store.sessions && typeof store.sessions === 'object') {
        return Object.keys(store.sessions).length;
    }
    if (typeof store.length === 'function') {
        return new Promise(resolve => store.length((error, n) => resolve(error ? null : n)));
    }
    return null;
}

async function logMemoryUsage() {
    const usage = process.memoryUsage();
    const mb = bytes => (bytes / 1024 / 1024).toFixed(1);
    const sessions = await countSessions().catch(() => null);
    const containerBytes = readContainerMemoryBytes();
    const containerPart = containerBytes === null ? '' : ` / container ${mb(containerBytes)}MB`;
    console.log(`[Memory] rss ${mb(usage.rss)}MB / heapUsed ${mb(usage.heapUsed)}MB / heapTotal ${mb(usage.heapTotal)}MB / external ${mb(usage.external)}MB / sessions ${sessions === null ? '不明' : sessions}${containerPart}`);

    // 急増・上限接近のときだけ、プロセス別の内訳を残す（通常時のログを太らせない）
    const totalBytes = containerBytes ?? usage.rss;
    const jumped = lastMemoryTotalBytes !== null && totalBytes - lastMemoryTotalBytes >= MEMORY_SPIKE_JUMP_BYTES;
    const nearLimit = totalBytes >= MEMORY_SPIKE_TOTAL_BYTES;
    const now = Date.now();
    if ((jumped || nearLimit) && now - lastSpikeLogAt >= 60 * 1000) {
        lastSpikeLogAt = now;
        const tops = topProcessesByRss(5)
            .map(p => `${p.name}(pid ${p.pid}) ${mb(p.rssBytes)}MB`)
            .join(' / ');
        console.log(`[MemorySpike] total ${mb(totalBytes)}MB${jumped ? ` (+${mb(totalBytes - lastMemoryTotalBytes)}MB in 1min)` : ''} top: ${tops || '取得できず'}`);
    }
    lastMemoryTotalBytes = totalBytes;
}

logMemoryUsage();
setInterval(() => {
    logMemoryUsage().catch(error => console.error('[Memory] 使用量の記録に失敗しました:', error));
}, MEMORY_LOG_INTERVAL_MS);

// ===================================================
// メモリ急増のウォッチドッグ（5秒間隔）
//   2026-11-29 の OOM では、external が 6.4MB→79.6MB に跳ねた記録の
//   直後、12秒以内に 512MB を超えて再起動した。1分間隔の記録と
//   「1分で+80MB／合計400MB」の条件では、跳ね始め（+73MB）を
//   すり抜けて内訳が残らなかった。そこで短い間隔で軽く見張り、
//   跳ね始めの瞬間にプロセス別内訳と external を残す。
//   通常時はログを出さない（サンプリングだけ）。
// ===================================================
const MEMORY_WATCH_INTERVAL_MS = 5 * 1000;
const MEMORY_WATCH_JUMP_BYTES = 30 * 1024 * 1024; // 5秒でこれ以上増えたら内訳を出す
const MEMORY_WATCH_EXTERNAL_BYTES = 50 * 1024 * 1024; // external がこれを超えたら内訳を出す（跨いだ時だけ）
const MEMORY_WATCH_TOTAL_BYTES = 250 * 1024 * 1024; // 合計がこれを超えたら内訳を出す（跨いだ時だけ）
const MEMORY_WATCH_DUMP_COOLDOWN_MS = 10 * 1000;
let lastWatchSample = null; // { totalBytes, externalBytes }
let lastWatchDumpAt = 0;

// アクティブなハンドルの種類と数（ソケットやファイルが増えていないかを見る目安）
function activeHandleSummary() {
    try {
        const counts = {};
        for (const handle of process._getActiveHandles()) {
            const name = handle?.constructor?.name || 'unknown';
            counts[name] = (counts[name] || 0) + 1;
        }
        return Object.entries(counts)
            .sort((a, b) => b[1] - a[1])
            .map(([name, count]) => `${name}:${count}`)
            .join(' ');
    } catch {
        return '取得できず';
    }
}

function checkMemoryWatchdog() {
    const usage = process.memoryUsage();
    const containerBytes = readContainerMemoryBytes();
    const totalBytes = containerBytes ?? usage.rss;
    const prev = lastWatchSample;
    lastWatchSample = { totalBytes, externalBytes: usage.external };
    if (!prev) return;

    const reasons = [];
    const jumpBytes = totalBytes - prev.totalBytes;
    if (jumpBytes >= MEMORY_WATCH_JUMP_BYTES) {
        reasons.push(`+${(jumpBytes / 1024 / 1024).toFixed(1)}MB in 5s`);
    }
    if (prev.externalBytes < MEMORY_WATCH_EXTERNAL_BYTES && usage.external >= MEMORY_WATCH_EXTERNAL_BYTES) {
        reasons.push(`external ${(usage.external / 1024 / 1024).toFixed(1)}MB`);
    }
    if (prev.totalBytes < MEMORY_WATCH_TOTAL_BYTES && totalBytes >= MEMORY_WATCH_TOTAL_BYTES) {
        reasons.push(`total ${(totalBytes / 1024 / 1024).toFixed(1)}MB`);
    }
    if (!reasons.length) return;

    const now = Date.now();
    if (now - lastWatchDumpAt < MEMORY_WATCH_DUMP_COOLDOWN_MS) return;
    lastWatchDumpAt = now;

    const mb = bytes => (bytes / 1024 / 1024).toFixed(1);
    const tops = topProcessesByRss(5)
        .map(p => `${p.name}(pid ${p.pid}) ${mb(p.rssBytes)}MB`)
        .join(' / ');
    console.log(`[MemorySpike] (${reasons.join(', ')}) rss ${mb(usage.rss)}MB / heapUsed ${mb(usage.heapUsed)}MB / external ${mb(usage.external)}MB / arrayBuffers ${mb(usage.arrayBuffers ?? 0)}MB${containerBytes === null ? '' : ` / container ${mb(containerBytes)}MB`} top: ${tops || '取得できず'} handles: ${activeHandleSummary()} recent: ${activity.recent() || 'なし'}`);
}

setInterval(() => {
    try {
        checkMemoryWatchdog();
    } catch (error) {
        console.error('[Memory] ウォッチドッグで失敗しました:', error);
    }
}, MEMORY_WATCH_INTERVAL_MS).unref();

// ===================================================
// ★ ② client が定義されたあとに各種イベントを読み込む
// ===================================================
const messageDeleteEvent = require('./events/delete-message-log.js');
const senduyuyu = require('./events/send-uyuyu.js');
const replyChatEvent = require('./events/reply-chat.js');
const commandHintEvent = require('./events/command-hint.js');
const honeypotEvent = require('./events/honeypot.js');
const messageLogEvent = require('./events/message-log.js');
const rankMessageEvent = require('./events/rank-message.js');
const rankVoiceEvent = require('./events/rank-voice.js');
const guildJoinEvent = require('./events/guild-join.js');
const stickyMessageEvent = require('./events/sticky-message.js');
const tempVcVoiceEvent = require('./events/temp-vc-voice.js');


// その他の個別イベント登録
client.on(messageDeleteEvent.name, (...args) => messageDeleteEvent.execute(...args));
client.on(senduyuyu.name, (...args) => senduyuyu.execute(...args));
client.on(replyChatEvent.name, (...args) => replyChatEvent.execute(...args));
client.on(commandHintEvent.name, (...args) => commandHintEvent.execute(...args));
client.on(honeypotEvent.name, (...args) => honeypotEvent.execute(...args));
client.on(messageLogEvent.name, (...args) => messageLogEvent.execute(...args));
client.on(rankMessageEvent.name, (...args) => rankMessageEvent.execute(...args));
client.on(rankVoiceEvent.name, (...args) => rankVoiceEvent.execute(...args));
client.on(guildJoinEvent.name, (...args) => guildJoinEvent.execute(...args));
client.on(stickyMessageEvent.name, (...args) => stickyMessageEvent.execute(...args));
client.on(tempVcVoiceEvent.name, (...args) => tempVcVoiceEvent.execute(...args));

// ★ Express に client インスタンスを登録
app.set('client', client);

client.commands = new Collection();
// 以降のコードはそのまま...

client.on('shardReady', id => console.log(`[Gateway] shard ${id} ready`));
client.on('shardDisconnect', (event, id) => console.warn(`[Gateway] shard ${id} disconnect code=${event?.code}`));
client.on('shardReconnecting', id => console.warn(`[Gateway] shard ${id} reconnecting`));
client.on('shardError', (error, id) => console.error(`[Gateway] shard ${id} error:`, error?.message || error));
client.on('error', error => console.error('[Client Error]', error?.message || error));
client.on('debug', info => { if (/gateway|identify|session|rate|429|connect/i.test(info)) console.log('[Gateway Debug]', info); });

client.on('ready', () => {
    console.log(`${client.user.tag}でログインしました。`);

    // YouTube / Twitch の通知の購読を、設定に合わせて整える（環境変数が無ければ何もしない）
    notify.start(client);

    // リマインダーの発火スケジューラ（読み戻した未発火分が対象。再起動中に期限が来た分も起動直後に発火する）
    reminders.startScheduler(client);

    // 所有者への一斉DM（!dmall-at）の発火スケジューラ
    scheduledOwnerDm.startScheduler(client);

    // 対戦申し込みの期限切れ（24時間）の掃除
    challenge.startSweeper(client);

    // 再起動前に進行中だった対局（オセロなど）を復元する。
    // コマンドが restoreSessions(client) を持っていれば自動で呼ぶ（対戦ゲームを増やしても index.js は触らなくてよい）
    for (const command of client.commands.values()) {
        if (typeof command.restoreSessions === 'function') {
            command.restoreSessions(client).catch(error => console.error(`[Restore] ${command.data.name} の対局の復元に失敗しました:`, error));
        }
    }

    const activities = [
        { name: `/help`, type: ActivityType.Watching },
        { name: 'うゆゆ をプレイ中', type: ActivityType.Playing },
        { name: 'うゆゆガチャ：/uyuyu-gacha をプレイ中', type: ActivityType.Playing },
        { name: `Ver. ${require('./package.json').version}`, type: ActivityType.Playing }
    ];

    // マイクラサーバーの状態に応じて、ステータスの表示を1つ追加する
    //   running  … サーバーが起動していて入れる状態
    //   starting … 起動処理中
    //   それ以外（停止中・自宅PCオフライン）は追加しない
    const minecraftActivity = () => {
        switch (agentBridge.getState()) {
            case 'running':
                return { name: 'マイクラサーバー 🟢起動中', type: ActivityType.Playing };
            case 'starting':
                return { name: 'マイクラサーバー 🟡起動処理中', type: ActivityType.Playing };
            default:
                return null;
        }
    };

    let index = 0;
    const updateActivity = () => {
        const list = [...activities];
        const mc = minecraftActivity();
        if (mc) list.push(mc);

        index %= list.length; // 項目数が増減しても範囲外にならないようにする
        client.user.setActivity(list[index]);
        index = (index + 1) % list.length;
    };

    updateActivity();
    setInterval(updateActivity, 10000);
});

// ===================================================
// ★ GitHub との設定同期（dataブランチ）
//   Render は再起動・再デプロイでファイルが元に戻るため、設定ファイルを data ブランチに保存しておき、
//   起動時にそこから読み戻す。
// ===================================================
const GITHUB_TIMEOUT_MS = 15000;

function githubSettings() {
    const token = process.env.GITHUB_TOKEN;
    const repo = process.env.GITHUB_REPO;
    if (!token || !repo) return null;
    return {
        repo,
        branch: process.env.GITHUB_BRANCH || "data",
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github.v3+json",
            "Content-Type": "application/json",
        },
    };
}

async function commitJsonToGitHubNow(filePath, contentData, commitMessage) {
    activity.record(`sync:${filePath}`);
    const github = githubSettings();
    if (!github) {
        console.error("[GitHub Sync] GITHUB_TOKEN または GITHUB_REPO が設定されていません。");
        return;
    }

    const url = `https://api.github.com/repos/${github.repo}/contents/${filePath}`;

    try {
        let sha = null;
        const getRes = await fetch(`${url}?ref=${github.branch}`, {
            headers: github.headers,
            signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
        });
        if (getRes.ok) {
            const fileData = await getRes.json();
            sha = fileData.sha;
        }

        const jsonString = JSON.stringify(contentData, null, 2);
        const contentBase64 = Buffer.from(jsonString, 'utf-8').toString('base64');

        const body = {
            message: commitMessage,
            content: contentBase64,
            branch: github.branch,
            ...(sha && { sha }),
        };

        const putRes = await fetch(url, {
            method: "PUT",
            headers: github.headers,
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
        });

        if (putRes.ok) {
            console.log(`[GitHub Sync] ${github.branch} ブランチの ${filePath} へのコミットに成功しました。`);
        } else {
            const err = await putRes.text();
            console.error("[GitHub Sync Error]", err);
        }
    } catch (error) {
        console.error("[GitHub Sync Failed]", error);
    }
}

// 同時に複数の変更が来ても、sha の食い違い（409）にならないよう 1 件ずつ順番にコミットする。
// さらに、同じファイルのコミット待ちが複数溜まった場合は、最新のスナップショットだけに畳む。
// 保存内容は常に「全データのスナップショット」なので、新しい内容で古い待ち分を置き換えても
// 失われる変更はない（各呼び出しの完了待ちは、畳んだ先のコミット完了で解決する）。
// 待ち分のスナップショットを保持し続けない分、GitHub API が遅いときのメモリ滞留も減る。
const pendingCommits = new Map(); // filePath -> { contentData, commitMessage, resolvers }
let commitDraining = false;

function commitJsonToGitHub(filePath, contentData, commitMessage = "auto: update json [skip render]") {
    return new Promise(resolve => {
        const pending = pendingCommits.get(filePath);
        if (pending) {
            // まだ実行されていない同じファイルのコミットがある → 最新の内容に差し替えて1件に畳む
            pending.contentData = contentData;
            pending.commitMessage = commitMessage;
            pending.resolvers.push(resolve);
            return;
        }
        pendingCommits.set(filePath, { contentData, commitMessage, resolvers: [resolve] });
        if (!commitDraining) {
            commitDraining = true;
            drainCommitQueue();
        }
    });
}

async function drainCommitQueue() {
    try {
        while (pendingCommits.size > 0) {
            const [filePath, entry] = pendingCommits.entries().next().value;
            pendingCommits.delete(filePath);
            try {
                await commitJsonToGitHubNow(filePath, entry.contentData, entry.commitMessage);
            } catch (error) {
                // commitJsonToGitHubNow は内部でエラーを処理する想定だが、念のためここでも落とさない
                console.error("[GitHub Sync Failed]", error);
            } finally {
                for (const resolve of entry.resolvers) resolve();
            }
        }
    } finally {
        commitDraining = false;
    }
}

// data ブランチの設定ファイルを読み戻して、ローカルの設定に反映する。
// ・失敗しても起動は続ける（ローカルのファイルをそのまま使う）
// ・サーバーごとに data ブランチの内容を優先し、data に無いサーバーはローカルの内容を残す
async function restoreConfigFromGitHub(filePath = 'config-channels.json') {
    const github = githubSettings();
    if (!github) return;

    try {
        const res = await fetch(`https://api.github.com/repos/${github.repo}/contents/${filePath}?ref=${github.branch}`, {
            headers: github.headers,
            signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
        });
        if (!res.ok) {
            console.warn(`[GitHub Sync] ${github.branch} ブランチの ${filePath} を取得できませんでした (HTTP ${res.status})。ローカルの設定を使います。`);
            return;
        }

        const file = await res.json();
        const remote = JSON.parse(Buffer.from(file.content || '', 'base64').toString('utf-8'));
        if (!remote || typeof remote !== 'object' || Array.isArray(remote)) {
            console.warn(`[GitHub Sync] ${filePath} の形式が正しくないため、読み戻しをスキップしました。`);
            return;
        }

        const guildIds = Object.keys(remote);
        updateChannelConfig(local => {
            for (const guildId of guildIds) {
                const remoteGuild = remote[guildId];
                if (!remoteGuild || typeof remoteGuild !== 'object') continue;
                // サーバー単位で丸ごと置き換えると、リモート側が古いコピーのときに
                // ローカルにしか無い新しいキー（babanukiChannel 等）が起動のたびに消えてしまう。
                // キー単位でマージする：リモートにあるキーはリモート優先、無いキーはローカルを残す
                local[guildId] = { ...(local[guildId] ?? {}), ...remoteGuild };
            }
        });
        console.log(`[GitHub Sync] ${github.branch} ブランチから ${guildIds.length} サーバー分の設定を読み戻しました。`);
        // 診断用：自動投稿先が読み戻し後に残っているか（消える不具合の切り分け）
        const { getChannelConfig } = require('./utils/channel-config.js');
        const withBabanuki = Object.entries(getChannelConfig())
            .filter(([, g]) => g && g.babanukiChannel)
            .map(([id, g]) => `${id}->${g.babanukiChannel}`);
        console.log(`[GitHub Sync] babanukiChannel 設定済み: ${withBabanuki.length ? withBabanuki.join(', ') : 'なし'}`);
        const withMahjong = Object.entries(getChannelConfig())
            .filter(([, g]) => g && g.mahjongChannel)
            .map(([id, g]) => `${id}->${g.mahjongChannel}`);
        console.log(`[GitHub Sync] mahjongChannel 設定済み: ${withMahjong.length ? withMahjong.join(', ') : 'なし'}`);
    } catch (error) {
        console.error('[GitHub Sync] 設定の読み戻しに失敗しました。ローカルの設定を使います:', error);
    }
}

// AI メッセージの記録（返信への反応判定や「続き」のつなぎに使う）も data ブランチに保存する。
// 変更があってから 2 分ほどまとめて 1 回コミットする（詳しくは ai-messages.js）
const AI_MESSAGES_FILE = 'ai-messages.json';

async function restoreAiMessagesFromGitHub(filePath = AI_MESSAGES_FILE) {
    const github = githubSettings();
    if (!github) return;

    try {
        const res = await fetch(`https://api.github.com/repos/${github.repo}/contents/${filePath}?ref=${github.branch}`, {
            headers: github.headers,
            signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
        });
        if (res.status === 404) {
            console.log(`[GitHub Sync] ${filePath} はまだ ${github.branch} ブランチにありません（初回起動）。`);
            return;
        }
        if (!res.ok) {
            console.warn(`[GitHub Sync] ${filePath} を取得できませんでした (HTTP ${res.status})。AI メッセージの記録なしで起動します。`);
            return;
        }

        const file = await res.json();
        const count = aiMessages.importRecords(JSON.parse(Buffer.from(file.content || '', 'base64').toString('utf-8')));
        console.log(`[GitHub Sync] AI メッセージの記録を ${count} 件読み戻しました。`);
    } catch (error) {
        console.error('[GitHub Sync] AI メッセージの記録の読み戻しに失敗しました:', error);
    }
}

if (githubSettings()) {
    aiMessages.setSaveHandler(data =>
        commitJsonToGitHub(AI_MESSAGES_FILE, data, 'auto: update ai-messages [skip render]'));
}

// 対戦ゲームのデータも data ブランチに保存する。
//   ・レート        … ratings.json  （utils/rating.js）
//   ・進行中の対局  … sessions.json （utils/sessions.js。再起動後に続きから遊べるようにする）
//   ・対戦申し込み  … pending-challenges.json （utils/pending-challenges.js。承諾待ちの申し込み）
//   ・ババ抜き勝敗  … babanuki-results.json （utils/babanuki-records.js。レートは付けず勝敗だけ）
//   ・ガチャ図鑑    … gacha-collection.json （utils/gacha-collection.js。所持記録と本日の対戦勝利者）
//   ・棋譜          … kifu-records.json （utils/kifu-store.js。30日保管、お気に入りは削除免除）
//   ・麻雀の対戦履歴 … mahjong-history.json （utils/mahjong-history-store.js。30日保管、お気に入りは削除免除）
//   ・リマインダー  … reminders.json （utils/reminders.js。発火済みは消える）
//   ・発言/ボイス集計 … rank-stats.json （utils/rank-stats.js。/rank 用。入室中セッションの開始時刻も含む）
// 変更があってから 10 秒ほどまとめて 1 回コミットする（詳しくは utils/json-store.js）。
// ・読み戻しに失敗したまま保存すると、data ブランチにある既存のデータを空の内容で上書きしてしまう。
//   そのため「読み戻しに成功した」または「初回でファイルがまだ無い」場合だけ、保存を有効にする。
// ・GITHUB_TOKEN / GITHUB_REPO が無い（ローカル実行）ときは何もしない。data/ 配下のファイルに保存される
const gameStores = [ratings.store, sessions.store, pendingChallenges.store, babanukiRecords.store, gachaCollection.store, kifuRecords.store, mahjongHistory.store, reminders.store, rankStats.store, scheduledOwnerDm.store, stickyMessages.store, rolePanels.store, tempVcStore.store];

async function restoreJsonStoreFromGitHub(store) {
    const github = githubSettings();
    if (!github) return;

    const enableSaving = () =>
        store.setSaveHandler(data =>
            commitJsonToGitHub(store.file, data, `auto: update ${store.label} [skip render]`));

    const MAX_ATTEMPTS = 3;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
            const res = await fetch(`https://api.github.com/repos/${github.repo}/contents/${store.file}?ref=${github.branch}`, {
                headers: github.headers,
                signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
            });
            if (res.status === 404) {
                console.log(`[GitHub Sync] ${store.file} はまだ ${github.branch} ブランチにありません（初回起動）。`);
                enableSaving();
                return;
            }
            if (!res.ok) throw new Error(`HTTP ${res.status}`);

            const file = await res.json();
            const count = store.importRecords(JSON.parse(Buffer.from(file.content || '', 'base64').toString('utf-8')));
            console.log(`[GitHub Sync] ${store.file} を ${count} 件読み戻しました。`);
            enableSaving();
            return;
        } catch (error) {
            console.warn(`[GitHub Sync] ${store.file} の読み戻しに失敗しました (${attempt}/${MAX_ATTEMPTS}):`, error.message);
            if (attempt < MAX_ATTEMPTS) await new Promise(resolve => setTimeout(resolve, attempt * 2000));
        }
    }
    console.error(`[GitHub Sync] ${store.file} を読み戻せなかったため、${github.branch} ブランチへの保存を無効にしました（既存のデータを上書きしないため）。原因を解消して再起動してください。`);
}

client.commitJsonToGitHub = commitJsonToGitHub;

// ===================================================
// ★ コマンドファイルの読み込み
// ===================================================
const foldersPath = path.join(__dirname, 'commands');
const commandFolders = fs.readdirSync(foldersPath);

for (const folder of commandFolders) {
    const commandsPath = path.join(foldersPath, folder);
    const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith('.js'));
    for (const file of commandFiles) {
        const filePath = path.join(commandsPath, file);
        const command = require(filePath);
        if ('data' in command && 'execute' in command) {
            command.category = folder;
            client.commands.set(command.data.name, command);
        } else {
            console.log(`[WARNING] The command at ${filePath} is missing a required "data" or "execute" property.`);
        }
    }
}

// ===================================================
// ★ イベント・インタラクション処理
// ===================================================

client.on(Events.InteractionCreate, async interaction => {
    // ロールパネルのボタン／セレクト（付け外し）もコマンドではなくこちらで受ける。
    // パネルは保存されているため、再起動をまたいでも処理できる
    if ((interaction.isButton() || interaction.isStringSelectMenu()) && rolePanels.isRolePanelInteraction(interaction.customId)) {
        activity.record('rolepanel:interact');
        try {
            await rolePanels.handleRolePanelInteraction(interaction);
        } catch (error) {
            console.error('[role-panel] 付け外しの処理に失敗しました:', error);
            try {
                if (!interaction.replied && !interaction.deferred) {
                    await interaction.reply({ content: '処理中にエラーが発生しました。もう一度お試しください。', flags: MessageFlags.Ephemeral });
                }
            } catch { /* 応答できなくても落とさない */ }
        }
        return;
    }

    // 対戦申し込みのボタン（受ける/辞退）は、コマンドではなくこちらで受ける。
    // 申し込みは保存されているため、時間切れ・再起動をまたいでも処理できる
    if (interaction.isButton() && challenge.isChallengeButton(interaction.customId)) {
        activity.record('challenge:button');
        try {
            await challenge.handleButton(interaction);
        } catch (error) {
            console.error('[challenge] 申し込みボタンの処理に失敗しました:', error);
            try {
                if (!interaction.replied && !interaction.deferred) {
                    await interaction.reply({ content: '処理中にエラーが発生しました。もう一度お試しください。', flags: MessageFlags.Ephemeral });
                }
            } catch { /* 応答できなくても落とさない */ }
        }
        return;
    }

    // 入力補完（autocomplete）はコマンド実行とは別に捌く
    if (interaction.isAutocomplete()) {
        const command = interaction.client.commands.get(interaction.commandName);
        if (command && typeof command.autocomplete === 'function') {
            try {
                await command.autocomplete(interaction);
            } catch (error) {
                console.error('[Autocomplete] 処理に失敗しました:', error);
            }
        }
        return;
    }

    // コンテキストメニュー（右クリック→アプリ）コマンドはこちらで捌く
    if (interaction.isContextMenuCommand()) {
        activity.record(`cmd:${interaction.commandName}`);
        const command = interaction.client.commands.get(interaction.commandName);
        if (!command) {
            console.error(`${interaction.commandName} に一致するコマンドが見つかりませんでした。`);
            return;
        }
        try {
            await command.execute(interaction);
        } catch (error) {
            console.error(error);
            const payload = { content: 'このコマンドの実行中にエラーが発生しました！', flags: MessageFlags.Ephemeral };
            try {
                if (interaction.replied || interaction.deferred) {
                    await interaction.followUp(payload);
                } else {
                    await interaction.reply(payload);
                }
            } catch (replyError) {
                console.error('[Interaction] エラー応答の送信に失敗しました:', replyError.message);
            }
        }
        return;
    }

    if (!interaction.isChatInputCommand()) return;
    activity.record(`cmd:/${interaction.commandName}`);

    const command = interaction.client.commands.get(interaction.commandName);

    if (!command) {
        console.error(`${interaction.commandName} に一致するコマンドが見つかりませんでした。`);
        return;
    }

    tips.wrapInteraction(interaction); // 返信Embedに💡Tipsを自動で足す

    try {
        await command.execute(interaction);
    } catch (error) {
        console.error(error);
        const payload = { content: 'このコマンドの実行中にエラーが発生しました！', flags: MessageFlags.Ephemeral };
        try {
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp(payload);
            } else {
                await interaction.reply(payload);
            }
        } catch (replyError) {
            // 期限切れなどで返信できなくても、ここで落とさない
            console.error('[Interaction] エラー応答の送信に失敗しました:', replyError.message);
        }
    }
});

// ===================================================
// ★ トークン取得・Bot起動処理（ローカル/環境変数両対応）
// ===================================================
let token;
const configPath = path.join(__dirname, 'config.json');

if (fs.existsSync(configPath)) {
    const config = require('./config.json');
    token = config.token;
} else {
    token = process.env.DISCORD_TOKEN;
}

async function main() {
    try {
        await restoreConfigFromGitHub();
        await restoreAiMessagesFromGitHub();
        for (const store of gameStores) await restoreJsonStoreFromGitHub(store);
        for (let attempt = 1; ; attempt++) {
            try {
                try {
                    const res = await fetch('https://discord.com/api/v10/gateway/bot', { headers: { Authorization: `Bot ${token}` } });
                    const body = await res.text();
                    console.log(`[Gateway] /gateway/bot status=${res.status} body=${body.slice(0, 300)}`);
                } catch (e) {
                    console.error('[Gateway] /gateway/bot 取得失敗:', e?.message || e);
                }
                console.log(`[Gateway] Discordへログインを試みます... (${attempt}回目)`);
                await Promise.race([
                    client.login(token),
                    new Promise((_, reject) => setTimeout(() => reject(new Error('ログインが60秒以内に完了しませんでした')), 60000)),
                ]);
                break;
            } catch (error) {
                console.error(`[Gateway] ログイン失敗 (${attempt}回目):`, error?.message || error);
                try { await client.destroy(); } catch {}
                console.log('[Gateway] 2分後に再試行します');
                await new Promise(resolve => setTimeout(resolve, 120000));
            }
        }
        // コマンド登録はRESTのレート制限で長く待つことがあるため、ログイン後に非同期で実行する
        deployCommands().catch(error => console.error('コマンドの登録中にエラーが発生しました:', error));
    } catch (error) {
        console.error('起動時にエラーが発生しました:', error);
    }
}

main();