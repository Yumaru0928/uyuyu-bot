'use strict';

// summarize-text.js
// /summarize 用のテキスト整形（Discord や Gemini に触らない純粋関数だけを集めたモジュール）。
// 入力メッセージはコマンド側で
// { authorName, content, createdAt(ミリ秒の数値), ownBot}
// の形に正規化してから渡すこと。

// 1件あたりの最大文字数（超えた分は切り捨てる）
const MAX_PER_MESSAGE_CHARS = 1000;
// プロンプトに載せる会話ログ全体の上限（超える場合は古い方から落とす）
const MAX_TRANSCRIPT_CHARS = 24000;
// Embed の description の上限
const EMBED_DESCRIPTION_LIMIT = 4096;

// 要約対象にできるメッセージだけを残す。
// Bot 自身の発言と、本文が空（添付のみ・スタンプのみ等）の発言を除外する。
function filterSummarizable(messages) {
return messages.filter(m =>
!m.ownBot &&
typeof m.content === 'string' &&
m.content.trim().length > 0
);
}

// JST の HH:MM 表記（環境のタイムゾーンに依存しないよう UTC+9 で固定する）
function formatTimeJst(createdAt) {
const d = new Date(new Date(createdAt).getTime() + 9 * 60 * 60 * 1000);
const hh = String(d.getUTCHours()).padStart(2, '0');
const mm = String(d.getUTCMinutes()).padStart(2, '0');
return `${hh}:${mm}`;
}

// 文字列をコードポイント単位で最大 max 文字に切り詰める
function truncateChars(text, max) {
const chars = [...text];
if (chars.length <= max) return text;
return `${chars.slice(0, max).join('')}…`;
}

// 正規化済みメッセージ（古い順）から、プロンプトに載せる会話ログを作る。
// 全体の上限を超える場合は古い発言から落とす。
// 戻り値: { text, used, dropped}（used = 載せた件数、dropped = 落とした件数）
function buildTranscript(messages) {
const lines = messages.map(m => {
const flat = m.content.replace(/\s+/g, ' ').trim();
return `[${formatTimeJst(m.createdAt)}] ${m.authorName}: ${truncateChars(flat, MAX_PER_MESSAGE_CHARS)}`;
});

let used = lines.length;
let text = lines.join('\n');
while (used > 0 && [...text].length > MAX_TRANSCRIPT_CHARS) {
used--;
text = lines.slice(lines.length - used).join('\n');
}
return { text, used, dropped: lines.length - used};
}

// 要約用のプロンプトを組み立てる
function buildSummaryPrompt(transcriptText, count) {
return `以下は Discord チャンネルの直近の会話ログ（${count}件、古い順）です。
この会話を日本語で要約してください。


## 話題の流れ
- （話題がどう移り変わったかを、時系列で箇条書きにする）

## 決まったこと・結論
- （決まったこと・結論を箇条書きにする。無ければ「特になし」とだけ書く）

## 未決事項・宿題
- （まだ決まっていないこと・誰かの宿題になっていることを箇条書きにする。無ければ「特になし」とだけ書く）


- 発言者名は、誰の発言か・誰の宿題かが分かる範囲で使ってよい。それ以外の個人情報は足さないこと。
- 会話ログに無いことを推測で補わないこと。
- 全体で2000文字以内に収めること。

--- 会話ログ ---
${transcriptText}`;
}

// Embed の description 用に切り詰める（上限を超えたら末尾に省略注記を付ける）
function truncateForEmbed(text, limit = EMBED_DESCRIPTION_LIMIT) {
const chars = [...text];
if (chars.length <= limit) return text;
const note = '\n…（長いため省略しました）';
return chars.slice(0, limit - [...note].length).join('') + note;
}

module.exports = {
MAX_PER_MESSAGE_CHARS,
MAX_TRANSCRIPT_CHARS,
EMBED_DESCRIPTION_LIMIT,
filterSummarizable,
formatTimeJst,
truncateChars,
buildTranscript,
buildSummaryPrompt,
truncateForEmbed
};
