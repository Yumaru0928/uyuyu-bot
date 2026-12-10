'use strict';

// /generate の失敗理由を利用者向けの文面に振り分ける。
// Cloudflare 側のエラー文面は種類で意味がまるで違う（フィルター拒否／認証・設定／混雑）ので、
// 一律の「制限や混雑のため」にすると利用者が次に何をすればいいか分からなくなる。

function describeGenerateError(error) {
    const message = String((error && error.message) || error || '');

    // コンテンツフィルター拒否（例: "Input prompt contains NSFW content."）
    if (/nsfw|content (policy|filter)|フィルター/i.test(message)) {
        return 'プロンプトがコンテンツフィルターに引っかかったみたい。表現を少し変えて、もう一度試してみてね。';
    }

    // 認証・設定側の問題（利用者にはどうにもできない）
    if (/認証|auth|unauthor|invalid access token|account.*not found|設定されていません/i.test(message)) {
        return '画像生成の設定側で問題が起きているみたいで、今は生成できない状態だよ。時間をおいても直らないときは、Botの管理者に知らせてね。';
    }

    // それ以外（制限・混雑・一時的な失敗）
    return '現在、画像生成APIの制限や混雑のため画像を生成できませんでした。少し時間をおいて、もう一度お試しください。';
}

module.exports = { describeGenerateError };
