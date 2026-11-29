// utils/activity-ring.js
// 直近の「Botが何をしていたか」を小さなリングバッファに残す。
// メモリ急増時のダンプ（index.js のウォッチドッグ）で一緒に表示し、
// 跳ねた直前に動いていた処理を後から特定できるようにするための記録。
// 残すのは処理の種類と名前だけ（ユーザー名・発言内容・個人情報は残さない）。
const MAX_ENTRIES = 60;

const entries = []; // { at, label } 古い順

function record(label) {
    entries.push({ at: Date.now(), label: String(label).slice(0, 80) });
    if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
}

// 直近 windowMs 以内の記録を「12s前 label」の形で返す（時系列順）
function recent(windowMs = 90 * 1000, limit = 20) {
    const now = Date.now();
    return entries
        .filter(e => now - e.at <= windowMs)
        .slice(-limit)
        .map(e => `${Math.round((now - e.at) / 1000)}s前 ${e.label}`)
        .join(' | ');
}

module.exports = { record, recent };
