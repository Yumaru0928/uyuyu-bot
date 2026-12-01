// ===================================================
// コマンド返信Embedへの「💡 Tips」自動付与
// ---------------------------------------------------
// ・各コマンドの返信がEmbedだったとき、先頭のEmbedのフッターに
//   Tipsを1つだけ足す（既存フッターがある場合は改行して追記）。
// ・選出は interaction.id から決定的に行う。同じインタラクション内では
//   何度 editReply されても同じTipsになる（チラつかない）。
// ・既にTipsフィールドがあるEmbed、フィールド数が上限(25)のEmbedには足さない。
// ===================================================

const TIP_MARKER = '💡 Tips:';

// コマンド名 → Tips候補（表示時にこの中から1つ選ばれる）
const TIPS = {
    'calculate-darts-checkout': [
        '推奨ルートだけでなく、2通り目以降のアレンジ候補も一緒に表示されるよ',
        '上がれないスコアだと「3投以内でチェックアウト不可能」と教えてくれるよ',
    ],
    'babanuki': [
        '招待リンクは別のサーバーの人や、DMで渡した相手でもそのまま使えるよ',
        '待機ルームは10分で自動で閉じる。空き席にBotを足せば2人からでも始められるよ',
        '待機ルームには最大4人まで参加できるよ',
        'サーバーに自動投稿チャンネルが設定されていれば、募集が自動で投稿されるよ',
    ],
    'blackjack': [
        'Aは11と数えて、21を超えそうになると自動で1に切り替わって数えるよ',
        '最初の2枚で21になると即決着。Hitで21になっても自動でスタンドするよ',
    ],
    'connect4': [
        '落とす前の確認表示は「確認: ON/OFF」ボタンで自分の分だけ切り替えられるよ',
        'Botが再起動しても対局は続きから復元される。無操作10分で時間切れだよ',
        '列の選択肢には「あと◯個入ります」と、その列の空き具合が表示されるよ',
        '勝った4つの駒は、盤面で色を変えてハイライト表示されるよ',
    ],
    'high-low': [
        '最初の数字と正解の数字が同じになることはないよ（違う数字を引き直してる）',
        'ボタンを押せるのは実行した本人だけ。30秒答えないと時間切れになるよ',
    ],
    'kifu': [
        '履歴は30日で消えるけど、Webページでお気に入りにすると消えず名前も付けられるよ',
        '棋譜コードを共有すれば、対局していない人でもリプレイを見られるよ',
        '麻雀の対戦履歴も /kifu に混ざって表示されるよ（直近3件まで）',
        '各履歴には詰み・千日手・時間切れなどの決着理由も表示されるよ',
    ],
    'mahjong': [
        'opponentをBotにすると、待たずにすぐ2人のBotと対局を始められるよ',
        'lengthで半荘戦も選べるよ。待機ルームの有効期限は約10分だよ',
        'サーバーに自動投稿チャンネルが設定されていれば、募集が自動で投稿されるよ',
        '待機ルームでは空席をBotで埋められるから、3人そろわなくても始められるよ',
    ],
    'maze': [
        'サイズは11×11固定で、実行するたびに形の違う迷路が出るよ',
        '入口は左側、出口は右側に開いているよ',
    ],
    'othello': [
        '盤面の🟡は今置ける場所。確認画面では何個ひっくり返せるかも教えてくれるよ',
        'Botの強さは3段階から選べて、省略時は「普通」。Bot戦はレートが変動しないよ',
        '置ける場所が1つもないときは、自動でパスになって相手の手番が続くよ',
        '人間同士の対戦では、自分の手番になるとメンションで知らせてくれるよ',
    ],
    'ranking': [
        'gameを省略すると既定のオセロになるよ。scopeで全体ランキングにも切り替えられるよ',
        'profileでは他の人の戦績も見られる。トップ10圏外でも自分の順位は出るよ',
        '/ranking profile では勝率や、全体とサーバーの両方の順位が見られるよ',
        'DMで /ranking top を使うと、全体ランキングの方が表示されるよ',
    ],
    'shogi': [
        '操作の選択肢は全部、合法手の中からだけ出るので反則手は選べない仕組みだよ',
        'Botはやねうら王エンジン。無操作30分で終了だけど、再起動後も続きから遊べるよ',
        '人間同士の対戦では、自分の手番になるとメンションで知らせてくれるよ',
        '終局後の再戦ボタンでは、先手と後手が入れ替わって新しい対局が始まるよ',
    ],
    'slot': [
        '大当たり（3つ揃い）の確率は5％。「おしい」の2つ揃いは20％だよ',
        'スピンボタンは60秒間有効で、押すたびに新しいメッセージで結果が出るよ',
        'スピンボタンを押せるのは、スロットを実行した本人だけだよ',
        '/slot はDMでも回せるよ',
    ],
    'uyuyu-gacha': [
        '10連の最後の1枠は必ずR以上。最低保証があるよ',
        '深夜0〜5時はsleeping、対戦で勝った日はtakeがプールに混ざるよ',
        'SSRが出ると結果の埋め込みが金色になるよ。当たりの目印にしてね',
        '12月はsanta、年末年始はnewyearの期間限定枠もプールに混ざるよ',
    ],
    'uyuyu-zukan': [
        '同じ絵文字を30個集めると銀枠、100個で金枠に進化するよ',
        '未所持の隠し枠はヒントだけ表示される。コンプリートするとタイトルが金色になるよ',
        '図鑑にはコンプリート率（％）と総所持数も合わせて表示されるよ',
        '今週お休み中でガチャに出ない絵文字も、図鑑の下で確認できるよ',
    ],
    'console': [
        '先頭の「/」は付けても自動で外れるから、コマンド名からそのまま書いてOKだよ',
        '使えるのは管理者IDに登録された人だけ。結果は本人にしか見えないよ',
    ],
    'link': [
        'キーはハイフン入りや小文字で打っても通るよ（自動で整えて判定してる）',
        'キーは使い捨てで期限付き。5回失敗すると10分間ロックされるよ',
    ],
    'start': [
        '起動が終わると接続先アドレスが自動で投稿されるから、1〜2分待つだけでいいよ',
        '連打防止で1分に1回まで。すでに起動中ならアドレスだけ教えてくれるよ',
    ],
    'disable-auto-react-channel': [
        '使えるのは「チャンネルの管理」権限がある人だけ。対象は実行したチャンネルだよ',
        '設定はサーバーごとに保存されるから、Botが再起動しても残るよ',
    ],
    'enable-auto-react-channel': [
        '無効化していないチャンネルで実行すると「既に有効だよ」と教えてくれるよ',
        'こちらも「チャンネルの管理」権限が必要。対象は実行したチャンネルだけだよ',
    ],
    'disable-auto-react-server': [
        'サーバー全体が対象。チャンネルごとに止めた設定は消えずに残って、全体を再開するとまた効くよ',
        '使えるのは「チャンネルの管理」権限がある人だけ。ダッシュボードからも切り替えられるよ',
    ],
    'enable-auto-react-server': [
        '全体で無効化していないサーバーで実行すると「既に有効だよ」と教えてくれるよ',
        '再開すると、チャンネルごとに止めていた設定もそのまま効くよ',
    ],
    'honeypot': [
        '処罰の初期設定はキック。BANやタイムアウトにもボタンで切り替えられるよ',
        '設定画面から、ハニーポット用とログ用のチャンネルをその場で新規作成できるよ',
    ],
    'set-delete-log-channel': [
        '実行したチャンネル自体が送信先になる。移したいときは新しい場所で実行し直すだけだよ',
        '「チャンネルの管理」権限が必要だよ。設定はサーバーごとに保存されるよ',
    ],
    'set-levelup-channel': [
        '実行したチャンネル自体が送信先になる。レベルアップのお知らせは設定したチャンネルにだけ届くよ',
        '未設定のサーバーではレベルアップ通知は届かないよ。ダッシュボードからも設定できるよ',
        '「チャンネルの管理」権限が必要だよ。設定はサーバーごとに保存されるよ',
    ],
    'avatar': [
        'targetを省略すると、自分のアバターが表示されるよ',
        '画像は1024サイズで表示されるから、保存用にもそのまま使えるよ',
    ],
    'chat': [
        'threadを有効にすると専用スレッドで会話を続けられるよ（DMでは作れない）',
        '画像やPDFを添付して質問もできる。modelで使うGeminiも選べるよ',
        '回答に数式が含まれると、自動で画像に変換して見やすく表示されるよ',
        '選んだモデルが混雑していると、自動で別のモデルに切り替えて回答するよ',
    ],
    'color': [
        '「#f00」のような3桁のHEXも、自動で6桁に展開して変換してくれるよ',
        'HEX・RGBどちらで入れても、HSLまでまとめて表示されるよ',
    ],
    'dice': [
        '最大で100個・1000面まで振れるよ（例：100d1000）',
        '結果が多いときは、途中を「ほか◯個」と省略して表示するよ',
        '出目の結果と一緒に、合計も自動で計算して表示されるよ',
    ],
    'generate': [
        'プロンプト作りに困ったら、先に/chatでAIに考えさせるのがおすすめだよ',
        '参考画像も添付できるけど、今はテキストのプロンプトが優先されるよ',
        '/generate はBotのいないDMでも使えるよ',
        '参考画像に添付できるのは画像ファイルだけ。それ以外だとエラーになるよ',
    ],
    'latex': [
        '数式中の「\\n」で改行できるよ。\\frac のようなコマンドはそのまま使えるよ',
        '前後に$を付けても自動で取り除かれるよ。DMでも使えるよ',
    ],
    'rank': [
        '発言やボイス滞在でXPが貯まって、レベルが上がるよ。レベルアップ通知は設定したチャンネルに届くよ',
        'typeでレベル・発言数・ボイス時間のランキングにも切り替えられるよ（省略時はランクカード）',
        'userオプションで他の人のランクカードも見られるよ',
        '発言XPにはクールダウンがあるから、連投しても荒稼ぎはできないよ',
        'トップ10に入っていなくても、ランキング表示では自分の順位が下に必ず出るよ',
        '/rank はサーバー内専用で、DMでは使えないよ',
    ],
    'remind': [
        '登録できるのは1人20件まで。期間は最長で30日先まで指定できるよ',
        'チャンネルに投稿できなかったときは、代わりにDMで知らせてくれるよ',
        '/remind list で未発火の一覧、/remind cancel で番号を指定して取り消せるよ',
        'DMで登録したリマインダーは、そのDMにそのままお知らせが届くよ',
    ],
    'summarize': [
        '要約できるのは発言が10件以上溜まってから。Bot自身の発言は数に入らないよ',
        'countで50件に絞ることもできるよ（省略時は直近100件）',
        '要約の結果はその場の全員に見える形で投稿されるよ',
        '本文のない発言（画像だけの投稿など）は要約の件数に入らないよ',
    ],
    'help': [
        '新しく追加されたコマンドも、自動でこの一覧に反映されるよ',
        '一覧はカテゴリごとに、日本語の見出しで整理されて表示されるよ',
    ],
    'info': [
        '稼働時間も表示されるから、Botがいつ再起動したかもここで分かるよ',
        '公式サイトとダッシュボードへのリンクボタンも付いているよ',
    ],
    'invite': [
        '招待リンクは、Botに必要な最小限の権限だけを要求する設定になっているよ',
        '管理者権限は含まれていないから、リンクをそのまま配っても安心だよ',
    ],
    'ping': [
        '表示される数値は、BotのWebSocket応答速度（ミリ秒）だよ',
        '返信はその場の全員に見える、公開メッセージだよ',
    ],
};

// 他機能の紹介プール。中身の薄いコマンドでは、ここからランダムに出す。
// 各エントリは単体で意味が通るよう、対象コマンド名（/xxx）を含めて書く。
const GLOBAL_TIPS = [
    '/calculate-darts-checkout でダーツの上がり目ルートを計算できるよ',
    '/babanuki でWeb版ババ抜きの対戦ルームを作って友達を招待できるよ',
    '/blackjack でBot相手のブラックジャックをすぐ始められるよ',
    '/connect4 で四目並べ対戦ができるよ。Botを指名すれば1人でも遊べるよ',
    '/high-low で数字の大小を当てるHigh&Lowゲームで遊べるよ',
    '/kifu で自分の対戦履歴とリプレイへのリンクをまとめて見られるよ',
    '/mahjong でWeb版の三人麻雀ルームを作って対局に招待できるよ',
    '/maze でランダムな迷路をその場で生成して遊べるよ',
    '/othello でオセロ対戦ができるよ。Botを指名すればBot戦になるよ',
    '/ranking で対戦ゲームのレートランキングや自分の戦績が見られるよ',
    '/shogi で将棋対戦ができるよ。Botを指名するとやねうら王が相手だよ',
    '/slot でうゆゆ絵文字のスロットを回して遊べるよ',
    '/uyuyu-gacha でうゆゆ絵文字の10連ガチャが引けるよ。図鑑にも記録されるよ',
    '/uyuyu-zukan で集めたうゆゆ絵文字の図鑑と所持状況が見られるよ',
    '/console でマイクラサーバーのコンソールにコマンドを送れるよ（管理者のみ）',
    '/link でMinecraftのアカウントとDiscordを紐づけできるよ',
    '/start でマイクラサーバーをDiscordから起動できるよ（紐づけ済みの人だけ）',
    '/disable-auto-react-channel でそのチャンネルの自動リアクションを止められるよ',
    '/enable-auto-react-channel で止めていた自動リアクションを再開できるよ',
    '/disable-auto-react-server でサーバー全体の自動リアクションを止められるよ',
    '/enable-auto-react-server でサーバー全体で止めていた自動リアクションを再開できるよ',
    '/honeypot で荒らし対策のハニーポットを設定できるよ',
    '/set-delete-log-channel でメッセージ削除ログの送信先を設定できるよ',
    '/set-levelup-channel でレベルアップ通知の送信先を設定できるよ',
    '/avatar で指定したユーザーのアバター画像を大きく表示できるよ',
    '/chat でGemini AIに質問したり相談したりできるよ',
    '/color でカラーコードをHEX・RGB・HSLに変換してプレビューできるよ',
    '/dice で「2d6」のように指定してサイコロを振れるよ',
    '/generate で文章からAI画像を生成できるよ',
    '/latex でLaTeXの数式をきれいな画像にして表示できるよ',
    '/rank で自分のランクカードや、レベル・発言数・ボイス時間のランキングが見られるよ',
    '/remind で未来の自分に通知を送れるよ',
    '/summarize でチャンネルの直近の会話をAIが要約してくれるよ',
    '/help でコマンドの一覧をカテゴリ別に見られるよ',
    '/info でうゆゆBotの詳細情報や公式サイトへのリンクが見られるよ',
    '/invite でBotを自分のサーバーに招待するリンクが取れるよ',
    '/ping でBotの応答速度をその場で確認できるよ',
];

// 新機能の紹介プール。date は追加日（YYYY-MM-DD）。
// 「最終更新（最新の追加日）から2週間以内に追加されたもの」だけが表示対象になる。
const NEW_FEATURES = [
    { date: '2026-11-17', text: '【新機能】対戦履歴がWebで見られるよ。/kifu のコードでリプレイ共有もできるよ' },
    { date: '2026-11-20', text: '【新機能】Web版の三人麻雀が遊べるよ。/mahjong からルームを作ってね' },
    { date: '2026-11-26', text: '【新機能】ガチャに新しい絵文字が3種増えたよ（モザイク・モザイク虹・渦巻き）' },
    { date: '2026-11-29', text: '【新機能】/summarize でチャンネルの直近の会話をAIが要約してくれるよ' },
    { date: '2026-11-29', text: '【新機能】/remind で未来の自分やチャンネルに通知を送れるよ。list・cancelもあるよ' },
    { date: '2026-11-29', text: '【新機能】/rank で発言数とボイス滞在時間のランキングが見られるよ' },
    { date: '2026-11-29', text: '【新機能】麻雀のBotに「レアリティ連動」が追加。ガチャの運で強さが決まるよ' },
    { date: '2026-11-30', text: '【新機能】ログインしたあと、元のページにそのまま戻れるようになったよ' },
    { date: '2026-11-30', text: '【新機能】このTips表示自体が新機能だよ。Embedのフッターを時々見てね' },
    { date: '2026-11-30', text: '【新機能】BotへのDM窓口にハレが常駐するようになったよ。気軽にどうぞ' },
    { date: '2026-11-30', text: '【新機能】/rank がレベル制になったよ。発言とボイスでXPが貯まって、ランクカードも出るよ' },
    { date: '2026-12-01', text: '【新機能】レベルアップ通知の送信先チャンネルを設定できるようになったよ。/set-levelup-channel かダッシュボードで設定してね' },
    { date: '2026-12-01', text: '【新機能】自動リアクションをサーバー全体で止められるようになったよ。/disable-auto-react-server かダッシュボードで設定してね' },
    { date: '2026-12-01', text: '【新機能】/info とBotのステータスにバージョン（Ver. 1.2.1）が表示されるようになったよ' },
    { date: '2026-12-01', text: '【新機能】Twitchの配信開始通知が使えるようになったよ。ダッシュボードの通知設定で追加してね' },
    { date: '2026-12-01', text: '【新機能】ガチャに新しい絵文字が2種増えたよ（ぼかし・号泣）' },
    { date: '2026-12-01', text: '【新機能】季節限定のうゆゆ絵文字が増えたよ。2月は節分とバレンタイン、3〜4月は桜が期間限定で出るよ' },
    { date: '2026-12-01', text: '【新機能】対戦申し込みは24時間有効になったよ。5分過ぎても「受ける」が押せるよ' },
];

// 最新の追加日から2週間以内に入った新機能だけを返す
function activeNewFeatures() {
    if (!NEW_FEATURES.length) return [];
    const DAY = 24 * 60 * 60 * 1000;
    const times = NEW_FEATURES.map((f) => Date.parse(f.date + 'T00:00:00Z'));
    const latest = Math.max(...times);
    return NEW_FEATURES.filter((f) => latest - Date.parse(f.date + 'T00:00:00Z') <= 14 * DAY).map((f) => f.text);
}

// ネタ・小ネタプール（PhigrosのTip風）。マスコット「うゆゆ」の台詞、
// メタなジョーク、開発者ネタ、励まし、フェイク速報など、読み物系を集めたもの。
// 全体の半分くらいはここから出る想定。
const FLAVOR_TIPS = [
    '💡 Tips: 💡 Tips: 💡 Tips: 💡 Tips:',
    'console.log("うゆゆ");',
    '前のTipを全部覚えている人は、かなりのうゆゆ通だね',
    'このTipはランダムで選ばれている。君に届いたのは運命だね',
    'Tipは読むと消えます（消えません',
    'ガチャよ当たれ（念',
    'このTipの長さは限られている。書きたいことは山ほどあるのに（言い訳',
    'うゆゆは今日もだいたい元気だよ',
    'うゆゆ……うゆゆ…………（寝てる）',
    'うゆゆの「う」は嬉しいの「う」らしい（諸説あり',
    'うゆゆは絵文字から生まれた。ルーツはDiscordのあの絵文字',
    'うゆゆを見かけたら、そっと見守ってあげてね',
    '開発者は本業の合間にこのBotを育てている。サボりではない（多分',
    'Botが急に再起動したら、大体メモリの仕業（確信',
    'うゆゆは無料プランのサーバー住まい。家賃はタダだが、たまに寝坊する',
    'このBotはAIと一緒に作られている。仲は良好だよ',
    'うゆゆ速報： 誰かがガチャでSSRを引いたらしい。誰とは言わない',
    '周知の事実: うゆゆBotの1年は365日である（当たり前',
    '豆知識：サイコロの1の裏は6。こういうのが本物の豆知識',
    'うゆゆ速報： 麻雀で誰かが役満を狙っている。頑張ってほしい',
    '君のことを信じている（うゆゆが',
    '誰に何を言われても、君は君だよ。うゆゆが保証する（保証書はない',
    '長時間の対局はほどほどに。水分補給も忘れずにね',
    '今日はなんだか良いことがありそうな気がする（根拠なし',
    '負けが込んできたら、一回深呼吸。うゆゆも応援してるよ',
    'このTipに意味はない。でも読んでくれてありがとう',
    'ガチャは回す前に深呼吸すると当たる気がする（気のせい',
    'Tipsは全部で100個以上ある。全部読んだ人は暇人認定です',
    'うゆゆ、と唱えると少しだけ幸せになれる（個人の感想',
    'このTipの役立ち度： 0（当社比',
    'エラー：Tipが見つかりません（見つかってる',
    '今日の運勢： /dice で1d100を振ると分かる（分からない',
    '新機能は大体、平日の昼間に生まれる',
    'バグを見つけたら、DM窓口でそっと教えてね',
    'このサーバーのどこかに、まだ誰も使っていないコマンドがある（多分',
    'うゆゆの絵文字はまだ増える予定。図鑑のコンプリートは遠い',
    '深夜のうゆゆは少し眠そうにしている（sleeping的な意味で',
    '対局に負けた日は、うゆゆも少しだけしょんぼりしている',
    '「うゆゆ」は言いにくい？ 3回唱えてみて。うゆゆ、うゆゆ、うゆゆ',
    'このTipが出たということは、君はラッキーな人だ（全員に出る',
];

// 専用Tipsも紹介プールもない場合の最終フォールバック
const FALLBACK_TIPS = [
    'コマンドの一覧と使い方は /help でいつでも確認できるよ',
    'うゆゆBotの詳しい情報は /info から公式サイトも見られるよ',
];

function hashSeed(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) {
        h = (h * 31 + s.charCodeAt(i)) >>> 0;
    }
    return h;
}

// 一時的なブースト（team Chinpans 向け）：自動リアクションの止め方を知らせるため、
// このサーバーでは /disable-auto-react-server に関するTipsを多めに出す。
// ★ team Chinpans がサーバー全体の無効化（または問題チャンネルの無効化）を設定したのを確認したら、
//   この仕掛け（BOOST_GUILD_ID / BOOST_COMMAND と pickTip 内のブースト判定）は削除すること。
const BOOST_GUILD_ID = '1425786331661078600'; // team Chinpans（Botの導入サーバー一覧で確認したID）
const BOOST_COMMAND = 'disable-auto-react-server';

function boostPool() {
    return [
        ...(TIPS[BOOST_COMMAND] || []),
        ...GLOBAL_TIPS.filter(t => t.includes(BOOST_COMMAND)),
        ...activeNewFeatures().filter(t => t.includes(BOOST_COMMAND)),
    ];
}

// seed（interaction.idなど）から決定的に1つ選ぶ。
// 配分は「実用3割・新機能2割・機能紹介1割・ネタ4割」。
function pickTip(commandName, seed, guildId) {
    const own = TIPS[commandName] && TIPS[commandName].length ? TIPS[commandName] : null;
    const fresh = activeNewFeatures();
    const base = String(seed == null ? '' : seed) + ':' + String(commandName == null ? '' : commandName);
    const h = hashSeed(base + '#pick');
    // ブースト対象サーバーでは約7割、コマンド紹介プールから出す
    if (guildId && String(guildId) === BOOST_GUILD_ID) {
        const pool = boostPool();
        if (pool.length && hashSeed(base + '#boost') % 10 < 7) {
            return pool[h % pool.length];
        }
    }
    const bucket = hashSeed(base) % 10;
    let list = null;
    if (bucket < 3 && own) list = own;
    else if (bucket < 5 && fresh.length) list = fresh;
    else if (bucket < 6 && GLOBAL_TIPS.length) list = GLOBAL_TIPS;
    else if (FLAVOR_TIPS.length) list = FLAVOR_TIPS;
    if (!list) list = own || (fresh.length ? fresh : null) || (GLOBAL_TIPS.length ? GLOBAL_TIPS : null) || (FLAVOR_TIPS.length ? FLAVOR_TIPS : null) || FALLBACK_TIPS;
    return list[h % list.length];
}

// EmbedのフッターにTipsを足す。既存フッターがある場合は改行して追記する。
// 足したら true、足さなかったら false（付与済み・フッター上限2048字超など）。
function addTipToEmbed(embed, commandName, seed, guildId) {
    if (!embed || typeof embed !== 'object') return false;
    const tipLine = TIP_MARKER + ' ' + pickTip(commandName, seed, guildId);
    if (embed.data && typeof embed.data === 'object') {
        // EmbedBuilder
        const footer = embed.data.footer || {};
        const cur = typeof footer.text === 'string' ? footer.text : '';
        if (cur.includes(TIP_MARKER)) return false;
        const text = cur ? cur + '\n' + tipLine : tipLine;
        if (text.length > 2048) return false;
        const next = { text };
        if (footer.icon_url) next.iconURL = footer.icon_url;
        embed.setFooter(next);
        return true;
    }
    const footer = embed.footer || {};
    const cur = typeof footer.text === 'string' ? footer.text : '';
    if (cur.includes(TIP_MARKER)) return false;
    const text = cur ? cur + '\n' + tipLine : tipLine;
    if (text.length > 2048) return false;
    embed.footer = { ...footer, text };
    return true;
}

// reply / editReply / followUp のペイロード先頭EmbedへTipsを差し込む
function applyTipsToPayload(options, commandName, seed, guildId) {
    if (!options || typeof options !== 'object') return;
    if (!Array.isArray(options.embeds) || options.embeds.length === 0) return;
    try {
        addTipToEmbed(options.embeds[0], commandName, seed, guildId);
    } catch {
        // Tips付与の失敗でコマンド実行を止めない
    }
}

const WRAPPED = Symbol('tipsWrapped');

// interaction の返信メソッドをラップする（InteractionCreate で execute 前に呼ぶ）
function wrapInteraction(interaction) {
    if (!interaction || interaction[WRAPPED]) return;
    const commandName = interaction.commandName;
    const seed = interaction.id;
    const guildId = interaction.guildId || null;
    for (const method of ['reply', 'editReply', 'followUp']) {
        if (typeof interaction[method] !== 'function') continue;
        const original = interaction[method].bind(interaction);
        interaction[method] = (options) => {
            applyTipsToPayload(options, commandName, seed, guildId);
            return original(options);
        };
    }
    interaction[WRAPPED] = true;
}

module.exports = { TIPS, GLOBAL_TIPS, NEW_FEATURES, activeNewFeatures, FLAVOR_TIPS, FALLBACK_TIPS, TIP_MARKER, pickTip, addTipToEmbed, applyTipsToPayload, wrapInteraction, BOOST_GUILD_ID, BOOST_COMMAND, boostPool };
