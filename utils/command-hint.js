// コマンドの文面をそのままメッセージとして貼ってしまった発言を検知する。
// スラッシュコマンドは、入力欄に「/」と打って出てくる候補から選ばないと発動せず、
// コピーした文面を送ってもただの文章として扱われてしまう。
// そういう発言を見つけたら、events/command-hint.js が使い方を案内する。

// 貼られた文面からコマンド名を取り出す。
// コードブロック（```）やインラインコードで囲まれていても検知する。
// commandNames は Bot が実際に持っているコマンド名の Set。
// 該当すればコマンド名、しなければ null を返す。
function detectPastedCommand(content, commandNames) {
    if (!content || !commandNames || commandNames.size === 0) return null;

    let text = content.trim();
    // コードブロックの囲みを外す
    text = text.replace(/^```[a-zA-Z0-9]*\s*\n?/, '').replace(/\n?```\s*$/, '').trim();
    // インラインコードの囲みを外す
    text = text.replace(/^`+/, '').replace(/`+$/, '').trim();

    const match = text.match(/^\/([a-z0-9_-]+)(?=[\s:]|$)/i);
    if (!match) return null;

    const name = match[1].toLowerCase();
    return commandNames.has(name) ? name : null;
}

// 案内文。コマンドは候補から選ぶものだということを伝える
function buildCommandHint(name) {
    return [
        'その文はコマンドとして認識されていないみたい。',
        `コマンドは、メッセージ入力欄に \`/${name}\` と打つと出てくる候補から選んで使うものだよ。`,
        '選んだら、入力欄に内容（オプション）を入れて送信してみてね。'
    ].join('\n');
}

module.exports = { detectPastedCommand, buildCommandHint };
