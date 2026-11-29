'use strict';

// ログイン後に戻る先（returnTo）の検証。
// サイト内のパスだけを許可し、外部サイトへ飛ばすオープンリダイレクトを防ぐ。

const MAX_LENGTH = 512;

function hasUnsafeChar(v) {
    for (let i = 0; i < v.length; i++) {
        const c = v.charCodeAt(i);
        if (c <= 0x20 || c === 0x7f) return true; // 空白・制御文字
    }
    return false;
}

function sanitizeReturnTo(value) {
    if (typeof value !== 'string') return null;
    const v = value.trim();
    if (!v || v.length > MAX_LENGTH) return null;
    if (!v.startsWith('/')) return null;
    if (v.startsWith('//')) return null; // プロトコル相対URL（//evil.example/...）
    if (v.includes('://')) return null; // 絶対URLの混入
    if (v.includes('\\')) return null; // バックスラッシュでの偽装
    if (hasUnsafeChar(v)) return null;
    if (v === '/auth' || v.startsWith('/auth/')) return null; // 認証ルート自身は戻り先にしない
    return v;
}

// Referer から同一オリジンのパスを取り出す（returnTo 未指定時のフォールバック）。
// トップページ（/）は戻り先にせず、従来どおりダッシュボードへ進める。
function returnToFromReferer(referer, host) {
    if (typeof referer !== 'string' || !referer) return null;
    if (typeof host !== 'string' || !host) return null;
    let url;
    try {
        url = new URL(referer);
    } catch {
        return null;
    }
    if (url.host !== host) return null;
    const p = url.pathname + url.search;
    if (p === '/') return null;
    return sanitizeReturnTo(p);
}

module.exports = { sanitizeReturnTo, returnToFromReferer };
