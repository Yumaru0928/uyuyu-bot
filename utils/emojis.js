// emojis.js
// うゆゆ絵文字のIDを1か所にまとめたもの。
// リアクション（events/send-uyuyu.js）、ガチャ（commands/games/uyuyu-gacha.js）、
// スロット（commands/games/slot.js）が、ここから必要な分を取り出して使う。
// 絵文字を追加・変更するときは、このファイルだけ直せばよい。

// 通常のうゆゆ絵文字（uyuyu_1 〜 uyuyu_15 と uyuyun）
const UYUYU_EMOJIS = [
    { name: 'uyuyu', id: '1549375294614540409' },
    { name: 'uyuyu_crying', id: '1557748837194403972' },
    { name: 'myumyumyu', id: '1557748839035838626' },
    { name: 'uyuyu_sleeping', id: '1557409093059219457' },
    { name: 'uyuyu_crashed', id: '1557407745676943392' },
    { name: 'uyuyu_makeup', id: '1557409243311644846' },
    { name: 'uyuyu_dango', id: '1557407749556408381' },
    { name: 'uyuyu_fucking', id: '1557407765704478900' },
    { name: 'uyuyu_null', id: '1557407751259291698' },
    { name: 'uyuyu_space', id: '1557407738919919666' },
    { name: 'uyuyu_sweating', id: '1557407767600570418' },
    { name: 'uyuyu_uhe', id: '1557407760986017853' },
    { name: 'uyuyu_WT', id: '1557407743931842610' },
    { name: 'uyuyu_take', id: '1557407787221516289' },
    { name: 'uyuyu_gliched', id: '1557407747627294761' },
    { name: 'uyuyu_rainbow', id: '1572104398946050088' },
    { name: 'uyuyu_golden', id: '1572106477492109372' },
    { name: 'uyuyu_hotcake', id: '1572248200981520404' },
    { name: 'uyuyu_peace_sign', id: '1572245778473287870' },
    { name: 'uyuyu_abstracted', id: '1575335077192405054' },
    { name: 'uyuyu_rainbow_abstracted', id: '1575335080950497283' },
    { name: 'uyuyu_screw', id: '1575335289755279360' },
    { name: 'uyuyu_blur', id: '1577177751276888206' },
    { name: 'uyuyu_wailing', id: '1577177859087138846' },
    { name: 'uyuyu_rainbow_wt', id: '1583793213897052262' },
    { name: 'uyuyu_good', id: '1588123257926852738' },
    { name: 'uyuyu_cool', id: '1588123275089940614' },
    { name: 'uyuyu_sheep', id: '1588375386939596901' },
    { name: 'uyuyun', id: '1558816474267910154' }
];

// リアクション専用（ガチャ・スロットには入っていない）
const ROLLING_UYUYU = { name: 'rolling_uyuyu', id: '1529182253207392267' };

// ガチャの季節限定枠（リアクション・スロットには入っていない）
const SANTA_UYUYU = { name: 'uyuyu_santa', id: '1572097202354917488' };
const TONAKAI_UYUYU = { name: 'uyuyu_tonakai', id: '1572248310935457882' };
const NEWYEAR_UYUYU = { name: 'uyuyu_newyear', id: '1572113293647151155' };
// 季節限定（2月）
const SETSUBUN_UYUYU = { name: 'uyuyu_setsubun', id: '1577179532400791562' };
const VALENTINE_UYUYU = { name: 'uyuyu_valentine', id: '1577179687900283033' };
// 季節限定（3〜4月）
const SAKURA_UYUYU = { name: 'uyuyu_sakura', id: '1577179529787740230' };

// スロット専用の絵文字
const SLOT_TRANSPARENT = '<a:transparent:1558522934438658119>'; // 透明（アニメーション）
const SLOT_EXTRA = '<:emoji_15:1557023770919698573>';

// メッセージ本文に書く形式（<:名前:ID>）
const asText = emoji => `<:${emoji.name}:${emoji.id}>`;

// ============================================================
// ガチャ図鑑システム用の定義（抽選ロジックは utils/gacha.js、記録は utils/gacha-collection.js）
// ============================================================

const byName = name => UYUYU_EMOJIS.find(e => e.name === name);

// 通常プール（レアリティ付き）。SSR の uyuyun は常設、SR/R/N は週替わりで一部が「お休み」になる
const GACHA_POOL = [
    { ...byName('uyuyun'), rarity: 'SSR', flavor: 'ゆがんで溶けかけた、でんせつのうゆゆ。巷では佐渡ヶ島に見えると言われている' },
    { ...byName('uyuyu_golden'), rarity: 'SSR', flavor: '金箔まみれのうゆゆ。光の当たり方で表情が変わる' },
    { ...byName('uyuyu_gliched'), rarity: 'SR', flavor: '色ずれとノイズまみれのうゆゆ。今にも消えそうで消えない' },
    { ...byName('uyuyu_space'), rarity: 'SR', flavor: '星空に溶けたうゆゆ。顔はよく見えないが、確かにいる' },
    { ...byName('uyuyu_null'), rarity: 'SR', flavor: '顔のないうゆゆ。手だけが存在を主張している' },
    { ...byName('uyuyu_rainbow'), rarity: 'SR', flavor: '虹色グラデーションのうゆゆ。一粒でだいぶカラフル' },
    { ...byName('uyuyu_rainbow_abstracted'), rarity: 'SR', flavor: '虹色が多角形に砕けたうゆゆ。キラキラしている' },
    { ...byName('uyuyu_wailing'), rarity: 'SR', flavor: '滝のような涙で号泣するうゆゆ。慰めると余計に泣く' },
    { ...byName('uyuyu_rainbow_wt'), rarity: 'SR', flavor: '虹色にぐにゃぐにゃ揺れるうゆゆ。見ていると目が回る' },
    { ...byName('uyuyu_cool'), rarity: 'SR', flavor: 'サングラスでキメたうゆゆ。指差しまで決まっている' },
    { ...byName('uyuyu_peace_sign'), rarity: 'R', flavor: 'ピースがキマってるうゆゆ。写真写りは上々' },
    { ...byName('uyuyu_good'), rarity: 'R', flavor: 'いいね！と親指を立てるうゆゆ。だいたい何でも肯定してくれる' },
    { ...byName('uyuyu_hotcake'), rarity: 'R', flavor: 'ホットケーキになったうゆゆ。シロップとバターのせ' },
    { ...byName('uyuyu_makeup'), rarity: 'R', flavor: 'まつげバサバサ、チークも入れたおめかしうゆゆ' },
    { ...byName('uyuyu_dango'), rarity: 'R', flavor: '串に刺さって3兄弟になったうゆゆ' },
    { ...byName('uyuyu_WT'), rarity: 'R', flavor: '傾いたままニヤリと笑ううゆゆ。『WT』の意味は誰も知らない' },
    { ...byName('myumyumyu'), rarity: 'R', flavor: '横にのびた顔のうゆゆ。みゅみゅみゅと鳴く…らしい' },
    { ...byName('uyuyu_abstracted'), rarity: 'R', flavor: '多角形に砕けたうゆゆ。角は多いが性格は丸い' },
    { ...byName('uyuyu_screw'), rarity: 'R', flavor: '渦に巻かれたうゆゆ。ぐるぐる回っている' },
    { ...byName('uyuyu_blur'), rarity: 'R', flavor: '強めのぼかしがかかったうゆゆ。ピントは一生合わない' },
    { ...byName('uyuyu'), rarity: 'N', flavor: 'すべての基本、ふつうのうゆゆ。あごに添えた手がトレードマーク' },
    { ...byName('uyuyu_crying'), rarity: 'N', flavor: '目に涙をためたうゆゆ。今にもこぼれそう' },
    { ...byName('uyuyu_crashed'), rarity: 'N', flavor: 'ぺしゃんこに潰れたうゆゆ。復旧には少し時間がかかる' },
    { ...byName('uyuyu_sweating'), rarity: 'N', flavor: '汗を飛ばして焦るうゆゆ。一体何があった' },
    { ...byName('uyuyu_uhe'), rarity: 'N', flavor: 'まぶたが半分落ちたうゆゆ。『うへ』としか言わない' },
    { ...byName('uyuyu_fucking'), rarity: 'N', flavor: '中指を立てたうゆゆ。だいぶ反抗的' },
];

// 条件ドロップ（隠し枠）。通常プールには入らない。
//  condition: 'win'      … 対戦ゲームでその日に勝利した人のプールにだけ混ざる
//             'night'    … 深夜帯（JST 0時〜5時）に引いたときだけプールに混ざる
//             'reaction' … ガチャからは出ない。自動リアクションの変化でのみ入手（events/send-uyuyu.js）
const GACHA_CONDITIONALS = [
    { ...byName('uyuyu_take'), rarity: 'SP', condition: 'win', hint: '勝負に勝った日のガチャに、たまに混ざっているらしい', flavor: 'しいたけの傘をかぶったうゆゆ。勝った日のガチャに紛れ込む' },
    { ...byName('uyuyu_sleeping'), rarity: 'SP', condition: 'night', hint: '夜更かしなうゆゆ。みんなが寝静まった頃にだけ姿を見せる', flavor: '鼻ちょうちんをふくらませて眠るうゆゆ' },
    { ...ROLLING_UYUYU, rarity: 'SP', condition: 'reaction', hint: '転がり続けるうゆゆ。どこかで出会える…かも', flavor: '逆さまになって転がり中のうゆゆ。まだ止まらない' },
    { ...SANTA_UYUYU, rarity: 'SP', condition: 'december', hint: 'サンタなうゆゆ。12月にだけ姿を見せる', flavor: 'サンタ帽のうゆゆ。12月だけの訪問者' },
    { ...TONAKAI_UYUYU, rarity: 'SP', condition: 'december', hint: 'トナカイなうゆゆ。12月にだけ姿を見せる', flavor: '角と赤い鼻のトナカイうゆゆ。ソリは引かない' },
    { ...NEWYEAR_UYUYU, rarity: 'SP', condition: 'newyear', hint: 'お正月なうゆゆ。年末年始にだけ姿を見せる', flavor: '鏡餅のてっぺん、みかんの上にいる極小うゆゆ' },
    { ...SETSUBUN_UYUYU, rarity: 'SP', condition: 'february', hint: '節分なうゆゆ。2月にだけ姿を見せる', flavor: '鬼の角が生えたうゆゆ。周りに豆が散らばっている' },
    { ...VALENTINE_UYUYU, rarity: 'SP', condition: 'february', hint: 'バレンタインなうゆゆ。2月にだけ姿を見せる', flavor: 'ハートのチョコを抱えたうゆゆ。あげるのか、もらったのか' },
    { ...byName('uyuyu_sheep'), rarity: 'SP', condition: 'sheep-year', hint: '未年の間だけ姿を見せる、もこもこのひつじうゆゆ', flavor: 'もこもこの羊毛に埋まったひつじうゆゆ。未年の主役' },
    { ...SAKURA_UYUYU, rarity: 'SP', condition: 'sakura', hint: '桜なうゆゆ。3〜4月にだけ姿を見せる', flavor: '桜の花冠をのせたうゆゆ。花びらと一緒に春に現れる' },
];

// 図鑑に並べる全種（通常プール26種＋条件枠10種 = 36種）
const GACHA_ALL = [...GACHA_POOL, ...GACHA_CONDITIONALS];

module.exports = { UYUYU_EMOJIS, ROLLING_UYUYU, SANTA_UYUYU, TONAKAI_UYUYU, NEWYEAR_UYUYU, SETSUBUN_UYUYU, VALENTINE_UYUYU, SAKURA_UYUYU, SLOT_TRANSPARENT, SLOT_EXTRA, asText, GACHA_POOL, GACHA_CONDITIONALS, GACHA_ALL };
