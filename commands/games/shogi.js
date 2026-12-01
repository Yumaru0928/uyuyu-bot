// commands/games/shogi.js  (discord.js v14 / CommonJS)
//
//   /shogi opponent:@ユーザー        → 人間との対戦（レート戦）
//   /shogi opponent:@Bot [level:..]  → Bot（やねうら王）との対戦（レート変動なし）
//
// ・Bot 戦のエンジンは utils/usi-engine.js（やねうら王。環境変数で別プロセス/WASM を選ぶ）
// ・進行中の対局は utils/sessions.js に保存され、Bot の再起動後は restoreSessions() で続きから遊べる
//   （保存するのは指し手の列だけ。盤面は指し手を最初から再生して復元する）
// ・操作は「動かす駒を選ぶ → 動かす先を選ぶ →（成れるときは）成る/成らない」。
//   持ち駒は「持ち駒を打つ → 駒 → 筋 → 段」。選択肢はすべて合法手から作るので、反則は選べない

const {
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ComponentType,
  MessageFlags,
  AttachmentBuilder,
} = require('discord.js');

const core = require('../../utils/shogi-core');
const boardImage = require('../../utils/board-image');
const rating = require('../../utils/rating');
const gachaCollection = require('../../utils/gacha-collection');
const kifuStore = require('../../utils/kifu-store');
const sessions = require('../../utils/sessions');
const { issueChallenge, registerStarter } = require('../../utils/challenge');
const { GAMES } = require('../../utils/games');
const { getEngine } = require('../../utils/usi-engine');

const GAME_ID = 'shogi'; // utils/games.js のキーと同じにする
const { BLACK, WHITE } = core;

// ---------- 設定 ----------
const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 無操作30分で終了（レート戦は手番の人が時間切れ負け）
const SESSION_STALE_MS = 24 * 60 * 60 * 1000; // 再起動後、最後の操作からこれ以上たった対局は復元せず中断する
const RESIGN_CONFIRM_MS = 30 * 1000; // 投了の確認ボタンを待つ時間

// 操作ミス対策: 各操作が有効になる画面の段階。古い画面（連打・再接続後など）からの操作は無視する
const REQUIRED_STAGE = {
  pick: 'pick', drop: 'pick', toggle: 'pick',
  dest: 'dest',
  promo1: 'promote', promo0: 'promote',
  dtype: 'droptype', dfile: 'dropfile', drank: 'droprank',
  confirm: 'confirm', cancel: 'confirm',
};

// ---------- 表示用 ----------
const SIDE = {
  [BLACK]: { mark: '▲', name: '先手' },
  [WHITE]: { mark: '△', name: '後手' },
};
const LEVEL_LABEL = { easy: '弱い', normal: '普通', hard: '強い' };
const HAND_ORDER = [core.ROOK, core.BISHOP, core.GOLD, core.SILVER, core.KNIGHT, core.LANCE, core.PAWN];

// 指す前の確認（既定はオン。「確認: ON/OFF」ボタンで、手番の人が自分の設定を切り替えられる）
const needsConfirm = (game, color) => game.players[color].confirm !== false;

// 手を「▲７六歩(77)」のように表す。成れる場面で成らない手には「不成」を付ける
function describe(game, mv) {
  const noPromo = !mv.drop && !mv.promo && game.game.legalMoves().some((m) => m.from === mv.from && m.to === mv.to && m.promo);
  return core.describeMove(game.game.pos, mv, { noPromo });
}

function handText(pos, color) {
  const parts = HAND_ORDER.filter((t) => pos.hands[color][t] > 0).map((t) => {
    const n = pos.hands[color][t];
    return core.KANJI[t] + (n > 1 ? core.kanjiCount(n) : '');
  });
  return parts.length > 0 ? parts.join(' ') : 'なし';
}

// 棒盤（BOD）形式。後手の駒は先頭に v を付ける。marks: マス → 'move'(動ける空きマス) | 'capture'(取れる駒)
function renderBoard(pos, marks = new Map()) {
  const lines = [
    `後手の持駒：${handText(pos, WHITE)}`,
    '  ９ ８ ７ ６ ５ ４ ３ ２ １',
    '+---------------------------+',
  ];
  for (let y = 0; y < 9; y++) {
    let row = '|';
    for (let x = 0; x < 9; x++) {
      const sq = y * 9 + x;
      const p = pos.board[sq];
      const mark = marks.get(sq);
      if (p) {
        const prefix = mark === 'capture' ? '*' : core.colorOf(p) === WHITE ? 'v' : ' ';
        row += prefix + core.pieceKanji(p);
      } else {
        row += mark === 'move' ? ' 〇' : ' ・';
      }
    }
    lines.push(`${row}|${core.KAN_NUM[y]}`);
  }
  lines.push('+---------------------------+', `先手の持駒：${handText(pos, BLACK)}`);
  return lines.join('\n');
}

// ---------- 選択肢の元になる合法手の整理 ----------
const boardMovesFrom = (legal) => {
  const byFrom = new Map();
  for (const mv of legal) {
    if (mv.drop) continue;
    if (!byFrom.has(mv.from)) byFrom.set(mv.from, []);
    byFrom.get(mv.from).push(mv);
  }
  return byFrom;
};
const dropTypesOf = (legal) => {
  const byType = new Map();
  for (const mv of legal) {
    if (!mv.drop) continue;
    if (!byType.has(mv.drop)) byType.set(mv.drop, []);
    byType.get(mv.drop).push(mv);
  }
  return byType;
};
const uniqueDests = (moves) => [...new Set(moves.map((m) => m.to))].sort((a, b) => a - b);

// ---------- メッセージの組み立て ----------
function marksFor(game) {
  const marks = new Map();
  const legal = game.game.legalMoves();
  const pos = game.game.pos;
  const add = (sq) => marks.set(sq, pos.board[sq] ? 'capture' : 'move');
  if (game.stage === 'dest' || game.stage === 'promote') {
    for (const mv of legal) if (mv.from === game.sel.from) add(mv.to);
  } else if (game.stage === 'dropfile') {
    for (const mv of legal) if (mv.drop === game.sel.dropType) add(mv.to);
  } else if (game.stage === 'droprank') {
    for (const mv of legal) if (mv.drop === game.sel.dropType && mv.to % 9 === game.sel.file) add(mv.to);
  }
  return marks;
}

// 盤面の表示。確認画面では「指した後の盤面」を見せる（移動先は * 、元の位置は 〇）
function boardFor(game) {
  const g = game.game;
  if (game.stage === 'confirm') {
    const mv = core.findLegalByUsi(g.legalMoves(), game.sel.usi);
    if (mv) {
      const pos = core.clonePosition(g.pos);
      core.doMove(pos, mv);
      const marks = new Map([[mv.to, 'capture']]);
      if (!mv.drop) marks.set(mv.from, 'move');
      return { pos, marks };
    }
  }
  return { pos: g.pos, marks: marksFor(game) };
}

function hintFor(game) {
  const pos = game.game.pos;
  const sel = game.sel;
  switch (game.stage) {
    case 'dest':
      return `選択中: ${core.squareLabel(sel.from)}の${core.pieceKanji(pos.board[sel.from])} → 動かす先を選んでください（〇=空き / *=取れる）`;
    case 'promote':
      return `${core.squareLabel(sel.to)}へ動かします。成りますか？`;
    case 'confirm': {
      const mv = core.findLegalByUsi(game.game.legalMoves(), sel.usi);
      if (!mv) return '';
      const notes = [];
      if (!mv.drop && pos.board[mv.to]) notes.push(`${core.pieceKanji(pos.board[mv.to])}を取ります`);
      const after = core.clonePosition(pos);
      core.doMove(after, mv);
      if (core.inCheck(after)) notes.push('王手になります');
      const legend = mv.drop ? '* = 打つ場所' : '* = 移動先 / 〇 = 元の位置';
      return `✅ この手でよろしいですか？ **${describe(game, mv)}**${notes.length ? `（${notes.join('・')}）` : ''}\n（${legend}。まだ指していません）`;
    }
    case 'droptype':
      return '打つ駒を選んでください';
    case 'dropfile':
      return `${core.KANJI[sel.dropType]}を打つ筋を選んでください`;
    case 'droprank':
      return `${core.KANJI[sel.dropType]}を${core.ZEN_DIGITS[8 - sel.file]}筋の何段に打ちますか？`;
    default:
      return '動かす駒を選んでください（持ち駒を打つときは「持ち駒を打つ」）';
  }
}

function buildHeader(game) {
  const p = game.players;
  const mode = game.ranked
    ? '【レート戦】'
    : `【Bot戦（やねうら王）・強さ:${LEVEL_LABEL[game.level]}・レート変動なし】`;
  const lines = [`${mode} ${SIDE[BLACK].mark}先手 **${p[BLACK].displayName}** vs ${SIDE[WHITE].mark}後手 **${p[WHITE].displayName}**`];
  if (game.events.length > 0) lines.push(game.events.join('\n'));
  if (game.note) lines.push(game.note);
  return lines;
}

// 盤面画像（Canvas）。作れない環境では null を返し、テキスト盤面で表示する
function boardFile(pos, marks = new Map()) {
  const buf = boardImage.renderShogi(pos, core, { marks });
  return buf ? [new AttachmentBuilder(buf, { name: 'board.png' })] : null;
}

function buildPlayMessage(game) {
  const g = game.game;
  const turn = g.turn;
  const check = core.inCheck(g.pos) ? '  🔴 **王手！**' : '';
  const lines = buildHeader(game);
  lines.push(`手番: ${SIDE[turn].mark}${SIDE[turn].name} <@${game.players[turn].id}>（${g.moves.length}手）${check}`);
  lines.push(hintFor(game));
  const view = boardFor(game);
  const files = boardFile(view.pos, view.marks);
  if (files) {
    // 画像のときは持ち駒を本文にも出す（画像は盤面のみ）
    lines.push(`後手の持駒：${handText(view.pos, WHITE)}`);
    lines.push(`先手の持駒：${handText(view.pos, BLACK)}`);
  } else {
    lines.push('```\n' + renderBoard(view.pos, view.marks) + '\n```');
  }
  return { content: lines.join('\n'), components: buildComponents(game), ...(files ? { files } : {}) };
}

function buildResult(game, text, { rematch = true } = {}) {
  const files = boardFile(game.game.pos);
  const lines = [text, ...buildHeader(game).slice(0, 1)];
  if (files) {
    lines.push(`後手の持駒：${handText(game.game.pos, WHITE)}`);
    lines.push(`先手の持駒：${handText(game.game.pos, BLACK)}`);
  } else {
    lines.push('```\n' + renderBoard(game.game.pos) + '\n```');
  }
  // 終局後もコレクタが生きている間だけ再戦できる（受け付けられない場合は付けない）
  const components = rematch
    ? [new ActionRowBuilder().addComponents(button('rematch', '🔄 再戦', ButtonStyle.Primary))]
    : [];
  return { content: lines.join('\n'), components, ...(files ? { files } : {}) };
}

// 新しい対局を作る（コマンド・再戦・申し込み承諾の共通）
// players は先手・後手の割り当て済みのものを渡す。申し込みの記録（JSON化される）からでも
// 組み立てられるよう、players / ranked / level / guildId だけで作れる形にしている
function createGame({ players, ranked, level, guildId }) {
  return {
    game: new core.ShogiGame(),
    players,
    ranked,
    level,
    guildId,
    events: [],
    note: null,
    busy: false,
    ended: false,
    notifyMessageId: null,
    ...newUiState(),
  };
}

// 再戦用の新しい対局を作る（先手・後手を入れ替える。確認ON/OFFなどの個人設定は本人のエントリごと移る）
function createRematchGame(game) {
  return createGame({
    players: { [BLACK]: game.players[WHITE], [WHITE]: game.players[BLACK] },
    ranked: game.ranked,
    level: game.level,
    guildId: game.guildId,
  });
}

function selectRow(id, placeholder, options) {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).addOptions(options),
  );
}
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

function buildComponents(game) {
  const g = game.game;
  const legal = g.legalMoves();
  const sel = game.sel;
  const rows = [];
  const buttons = [];

  switch (game.stage) {
    case 'pick': {
      const byFrom = boardMovesFrom(legal);
      if (byFrom.size > 0) {
        const options = [...byFrom.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([from, moves]) => ({
            label: `${core.squareLabel(from)} ${core.pieceKanji(g.pos.board[from])}`,
            description: `${uniqueDests(moves).length}か所に動けます`,
            value: String(from),
          }));
        rows.push(selectRow('pick', '① 動かす駒を選んでください', options));
      }
      buttons.push(
        button('drop', '持ち駒を打つ', ButtonStyle.Primary, dropTypesOf(legal).size === 0),
        button('toggle', `確認: ${needsConfirm(game, g.turn) ? 'ON' : 'OFF'}`),
      );
      break;
    }
    case 'dest': {
      const moves = legal.filter((m) => m.from === sel.from);
      const options = uniqueDests(moves).map((to) => {
        const variants = moves.filter((m) => m.to === to);
        const capture = g.pos.board[to] !== 0;
        let description;
        if (variants.length === 2) description = '成る・成らないを選べます';
        else if (variants[0].promo) description = '成ります（必須）';
        return {
          label: `${core.squareLabel(to)}${capture ? '（取る）' : ''}`,
          ...(description ? { description } : {}),
          value: String(to),
        };
      });
      rows.push(selectRow('dest', '② 動かす先を選んでください', options));
      buttons.push(button('back', '駒を選び直す'));
      break;
    }
    case 'promote':
      buttons.push(button('promo1', '成る', ButtonStyle.Success), button('promo0', '成らない', ButtonStyle.Primary), button('back', '戻る'));
      break;
    case 'confirm':
      buttons.push(button('confirm', 'この手で指す', ButtonStyle.Success), button('cancel', 'やり直す'));
      break;
    case 'droptype': {
      const options = [...dropTypesOf(legal).entries()]
        .sort((a, b) => HAND_ORDER.indexOf(a[0]) - HAND_ORDER.indexOf(b[0]))
        .map(([type, moves]) => ({
          label: `${core.KANJI[type]}（${g.pos.hands[g.turn][type]}枚）`,
          description: `${moves.length}か所に打てます`,
          value: String(type),
        }));
      rows.push(selectRow('dtype', '打つ駒を選んでください', options));
      buttons.push(button('back', '戻る'));
      break;
    }
    case 'dropfile': {
      const files = [...new Set(legal.filter((m) => m.drop === sel.dropType).map((m) => m.to % 9))].sort((a, b) => a - b);
      rows.push(selectRow('dfile', '打つ筋を選んでください', files.map((x) => ({
        label: `${core.ZEN_DIGITS[8 - x]}筋`,
        value: String(x),
      }))));
      buttons.push(button('back', '戻る'));
      break;
    }
    case 'droprank': {
      const ranks = legal.filter((m) => m.drop === sel.dropType && m.to % 9 === sel.file).map((m) => (m.to / 9) | 0).sort((a, b) => a - b);
      rows.push(selectRow('drank', '打つ段を選んでください', ranks.map((y) => ({
        label: `${core.KAN_NUM[y]}段`,
        value: String(y),
      }))));
      buttons.push(button('back', '戻る'));
      break;
    }
    default:
      break;
  }

  buttons.push(button('resign', '投了', ButtonStyle.Danger));
  rows.push(new ActionRowBuilder().addComponents(...buttons));
  return rows;
}

// ---------- 結果の確定とレート記録 ----------
// outcome: { winner: BLACK|WHITE|null, reason }
function settle(game, outcome) {
  const p = game.players;
  const n = game.game.moves.length;
  const w = outcome.winner;
  const loser = w === null ? null : 1 - w;
  const who = (c) => `${SIDE[c].mark}${SIDE[c].name} **${p[c].displayName}**`;

  let text;
  switch (outcome.reason) {
    case 'checkmate':
      text = `🎉 詰み！ ${who(w)} の勝ち！（${n}手）`;
      break;
    case 'nomove':
      text = `🎉 ${who(loser)} は指せる手がありません。${who(w)} の勝ち！（${n}手）`;
      break;
    case 'resign':
      text = `🏳️ ${who(loser)} が投了しました。${who(w)} の勝ち！（${n}手）`;
      break;
    case 'timeout':
      text = `⌛ ${who(loser)} が時間切れです。${who(w)} の勝ち！（${n}手）`;
      break;
    case 'perpetual':
      text = `⚠️ 連続王手の千日手です。${who(loser)} の反則負け。${who(w)} の勝ち！（${n}手）`;
      break;
    case 'repetition':
      text = `🤝 千日手（同一局面4回）で引き分けです。（${n}手）`;
      break;
    default: // maxply
      text = `🤝 ${n}手に達したため、持将棋として引き分けです。`;
  }

  if (game.ranked) {
    try {
      const r = rating.recordMatch({
        game: GAME_ID,
        guildId: game.guildId,
        userA: p[BLACK].id,
        userB: p[WHITE].id,
        result: w === BLACK ? 'a' : w === WHITE ? 'b' : 'draw',
      });
      const fmt = (c, x) =>
        `${SIDE[c].mark} ${p[c].displayName}: ${x.before} → **${x.after}** (${x.delta >= 0 ? '+' : ''}${x.delta})`;
      text += `\n📈 レート変動\n${fmt(BLACK, r.a)}\n${fmt(WHITE, r.b)}`;
    } catch (err) {
      console.error('[shogi] rating error:', err);
      text += '\n⚠️ 戦績の保存に失敗しました。';
    }
  } else {
    text += '\n(Bot戦のためレートは変動しません)';
  }

  // ガチャ図鑑の条件ドロップ（uyuyu_take）用：人間の勝者を「本日の勝利者」として記録する
  if (w !== null && p[w] && !p[w].isAi) {
    try {
      gachaCollection.markWin(p[w].id);
    } catch (err) {
      console.error('[shogi] ガチャ勝利記録エラー:', err);
    }
  }

  // 棋譜を保存する（指し手は USI の列をそのまま使う。失敗しても結果表示は出す）
  try {
    const rec = kifuStore.recordGame({
      game: GAME_ID,
      players: [BLACK, WHITE].map((c) => ({ id: p[c].id, name: p[c].displayName, bot: Boolean(p[c].isAi) })),
      firstId: p[BLACK].id,
      winnerId: w === null ? null : p[w].id,
      reason: outcome.reason,
      moves: [...game.game.moves],
      level: game.ranked ? null : game.level,
    });
    if (rec) {
      const base = process.env.PUBLIC_BASE_URL || 'https://uyuyu-bot.onrender.com';
      text += `\n📜 対戦履歴コード: **${rec.code}** ・ [対戦履歴を見る](${base}/play/kifu/${rec.code})`;
    }
  } catch (err) {
    console.error('[shogi] 棋譜の保存エラー:', err);
  }
  return text;
}

// ---------- Bot（やねうら王）の手番 ----------
// 手を指して、終局していればその結果（outcome）を返す。続行なら null
async function aiTurn(game) {
  const g = game.game;
  const aiColor = g.turn;

  let usi = null;
  try {
    usi = (await getEngine().bestMove(g.moves, game.level)).move;
  } catch (err) {
    console.error('[shogi] エンジンエラー:', err.message);
  }

  if (usi === 'resign') return { winner: 1 - aiColor, reason: 'resign' };

  let mv = usi ? core.findLegalByUsi(g.legalMoves(), usi) : null;
  if (!mv) {
    // エンジンが応答しない・想定外の手を返したときも、対局が止まらないようにする
    if (usi) console.warn(`[shogi] エンジンの手を指せません: ${usi}`);
    const legal = g.legalMoves();
    mv = legal[Math.floor(Math.random() * legal.length)];
    game.note = '⚠️ Botの思考エンジンが応答しなかったため、ランダムな手を指しました。';
  }
  game.events.push(describe(game, mv));
  g.play(mv);
  return g.outcome();
}

// ---------- 保存と復元 ----------
const activeIds = new Set(); // いま操作を受け付けている対局のメッセージID
const restoringIds = new Set(); // 復元の処理中の対局（restoreSessions の二重実行を防ぐ）
const GONE_CODES = new Set([10003, 10008, 50001, 50013]); // メッセージ/チャンネルが無い・見られない

function saveSession(game, message) {
  sessions.put(GAME_ID, message.id, {
    channelId: message.channelId,
    guildId: game.guildId,
    moves: game.game.moves,
    players: game.players,
    ranked: game.ranked,
    level: game.level,
    notifyMessageId: game.notifyMessageId ?? null,
  });
}

function isValidSession(s) {
  const okPlayer = (p) => p && typeof p.id === 'string' && typeof p.displayName === 'string';
  return (
    Array.isArray(s.moves) && s.moves.every((m) => typeof m === 'string') &&
    okPlayer(s.players?.[BLACK]) && okPlayer(s.players?.[WHITE]) &&
    typeof s.channelId === 'string' && typeof s.ranked === 'boolean'
  );
}

const newUiState = () => ({ stage: 'pick', sel: {} });

// ---------- 対局の進行（新規開始・復元で共通） ----------
function startSession(game, message) {
  activeIds.add(message.id);
  saveSession(game, message);

  const humanIds = new Set(Object.values(game.players).filter((p) => !p.isAi).map((p) => p.id));
  const collector = message.createMessageComponentCollector({ idle: IDLE_TIMEOUT_MS });
  const deny = (i, text) => i.reply({ content: text, flags: MessageFlags.Ephemeral });

  // 手番通知: 盤面メッセージの編集でメンションしても通知は飛ばないため、手番が移るたびに
  // メンション専用の新しいメッセージを送る。前の通知は消して、チャンネルに溜めないようにする
  async function notifyTurn() {
    if (!game.ranked) return; // 人間同士の対戦だけ（Bot戦は操作中の本人が画面を見ている）
    const turnPlayer = game.players[game.game.turn];
    if (!turnPlayer || turnPlayer.isAi) return;
    try {
      await clearNotify();
      const sent = await message.channel.send({
        content: `🔔 <@${turnPlayer.id}> あなたの手番です（${GAMES[GAME_ID].label}）`,
        allowedMentions: { users: [turnPlayer.id] },
      });
      game.notifyMessageId = sent.id;
      saveSession(game, message);
    } catch (err) {
      console.error('[shogi] 手番通知エラー:', err);
    }
  }

  async function clearNotify() {
    if (!game.notifyMessageId) return;
    const id = game.notifyMessageId;
    game.notifyMessageId = null;
    try {
      const old = await message.channel.messages.fetch(id).catch(() => null);
      if (old) await old.delete().catch(() => {});
    } catch {
      // 通知の後始末に失敗しても対局は続ける
    }
  }

  // 終局の確定はここに集約する。投了の確認中に時間切れになるなどしても、二重に結果・レートを記録しない
  function endGame(outcome) {
    if (game.ended) return null;
    game.ended = true;
    sessions.remove(GAME_ID, message.id); // 終わった対局は復元対象から外す（再戦ボタン用にコレクタは残す）
    clearNotify().catch(() => {});
    return settle(game, outcome);
  }

  // 手を指す（Bot が相手なら続けてBotの手も指す）。画面の更新までここで行う
  async function commitMove(i, mv) {
    const g = game.game;
    game.events = [];
    game.note = null;
    Object.assign(game, newUiState());
    game.events.push(describe(game, mv));
    g.play(mv);

    let outcome = g.outcome();
    let respond = (payload) => i.update(payload);

    if (!outcome && game.players[g.turn].isAi) {
      game.busy = true; // Bot が考えている間は、ほかの操作を受け付けない
      try {
        saveSession(game, message); // 考えている途中で落ちても、ここから再開できる
        await i.deferUpdate(); // 3秒を超えるかもしれないので先に応答する
        respond = (payload) => i.editReply(payload);
        outcome = await aiTurn(game);
      } finally {
        game.busy = false;
      }
    }

    if (game.ended) return undefined; // Botが考えている間に、投了などで終局が確定していた
    if (outcome) {
      const text = endGame(outcome);
      return text ? respond(buildResult(game, text)) : undefined;
    }
    saveSession(game, message);
    const r = await respond(buildPlayMessage(game));
    await notifyTurn(); // 手番が相手に移ったらメンションで知らせる
    return r;
  }

  // 投了は、押した本人にだけ見える確認を出してから確定する（ほかの人の画面は変えない）
  async function confirmResign(i) {
    // 確認メッセージ「自身」に対してボタンを待つこと。
    // i.reply() の戻り値（InteractionResponse）の awaitMessageComponent は、元のインタラクションの
    // メッセージ（盤面メッセージ）を対象にしてしまい、確認メッセージのクリックを拾えないため、
    // withResponse で確認メッセージの Message を取得して、そちらで待つ。
    const prompt = await i.reply({
      content: '⚠️ 本当に投了しますか？ 投了すると**負け**になります。',
      components: [
        new ActionRowBuilder().addComponents(
          button('resign:yes', '投了する', ButtonStyle.Danger),
          button('resign:no', '続ける', ButtonStyle.Secondary),
        ),
      ],
      flags: MessageFlags.Ephemeral,
      withResponse: true,
    });
    const promptMessage = prompt?.resource?.message ?? (await i.fetchReply());

    let answer;
    try {
      answer = await promptMessage.awaitMessageComponent({
        componentType: ComponentType.Button,
        filter: (c) => c.user.id === i.user.id,
        time: RESIGN_CONFIRM_MS,
      });
    } catch {
      await i.editReply({ content: '投了の確認がタイムアウトしました。対局は続行します。', components: [] }).catch(() => {});
      return;
    }

    if (answer.customId !== 'resign:yes') {
      await answer.update({ content: '投了をやめました。対局を続けます。', components: [] }).catch(() => {});
      return;
    }
    const loser = i.user.id === game.players[BLACK].id ? BLACK : WHITE;
    const text = endGame({ winner: 1 - loser, reason: 'resign' }); // 確認している間に終局していたら null
    await answer.update({ content: text ? '投了しました。' : '対局はすでに終了しています。', components: [] }).catch(() => {});
    if (text) await message.edit(buildResult(game, text)).catch((err) => console.error('[shogi] resign edit error:', err));
  }

  // 再戦ボタン。Bot戦はその場で開始、人間同士は相手の承諾を取ってから開始する
  async function handleRematch(i) {
    if (!game.ended) return deny(i, '対局が終わるまで再戦はできません。');
    if (game.rematchStarted) return deny(i, 'すでに再戦の手続きが始まっています。');
    game.rematchStarted = true;
    await message.edit({ components: [] }).catch(() => {}); // 元の結果画面のボタンは消す（二重開始防止）

    const next = createRematchGame(game);

    if (!game.ranked) {
      // Bot戦: 申し込みなしで即開始
      if (next.players[next.game.turn].isAi) {
        // Botが先手: エンジンの手に時間がかかるので先に応答しておく
        await i.deferReply();
        const outcome = await aiTurn(next);
        if (outcome) {
          await i.editReply(buildResult(next, settle(next, outcome), { rematch: false }));
          return;
        }
        await i.editReply(buildPlayMessage(next));
      } else {
        await i.reply(buildPlayMessage(next));
      }
      const msg = await i.fetchReply();
      startSession(next, msg);
      return;
    }
    // 人間同士: 相手の承諾を取る（対戦申し込みと同じ流れ）
    // 申し込みを出して終わる。承諾されたら registerStarter 側で再戦の対局が始まる
    const opponentEntry = Object.values(next.players).find((pl) => pl.id !== i.user.id);
    await issueChallenge(i, {
      gameId: GAME_ID,
      opponent: { id: opponentEntry.id },
      players: next.players,
      level: next.level,
      guildId: next.guildId,
    });
  }

  collector.on('collect', async (i) => {
    try {
      if (!humanIds.has(i.user.id)) return deny(i, 'この対局の参加者ではありません。');

      if (i.customId === 'rematch') return handleRematch(i);

      // 投了（どちらでも可）。確認を挟む
      if (i.customId === 'resign') return confirmResign(i);

      if (game.busy) return deny(i, 'Botが考え中です。少しお待ちください。');
      if (game.ended) return deny(i, 'この対局は終了しています。');

      const g = game.game;
      if (i.user.id !== game.players[g.turn].id) return deny(i, 'あなたの手番ではありません。');

      const legal = g.legalMoves();
      const num = Number(i.values?.[0]);
      const sel = game.sel;
      const refresh = () => i.update(buildPlayMessage(game));
      const reset = () => {
        Object.assign(game, newUiState());
        return refresh();
      };

      // 古い画面からの操作（連打・再接続後など）は、何も実行せず最新の画面に更新するだけにする
      const needStage = REQUIRED_STAGE[i.customId];
      if (needStage && game.stage !== needStage) return refresh();

      // 指す前の確認が必要なら確認画面へ。不要（確認OFF）ならそのまま指す
      const proposeMove = (mv) => {
        if (!needsConfirm(game, g.turn)) return commitMove(i, mv);
        game.stage = 'confirm';
        game.sel = { usi: core.moveToUsi(mv), ply: g.moves.length };
        return refresh();
      };

      switch (i.customId) {
        case 'pick':
          if (!boardMovesFrom(legal).has(num)) return reset();
          game.stage = 'dest';
          game.sel = { from: num };
          return refresh();

        case 'drop':
          game.stage = 'droptype';
          game.sel = {};
          return refresh();

        case 'toggle': {
          const me = game.players[g.turn];
          me.confirm = !needsConfirm(game, g.turn);
          game.note = me.confirm ? '✅ 指す前に確認します。' : '⚡ 確認なしで、選んだらすぐ指します。';
          saveSession(game, message);
          return refresh();
        }

        case 'dest': {
          const moves = legal.filter((m) => m.from === sel.from && m.to === num);
          if (moves.length === 0) return reset();
          if (moves.length === 1) return proposeMove(moves[0]);
          game.stage = 'promote'; // 成る・成らないの両方が可能
          game.sel = { from: sel.from, to: num };
          return refresh();
        }

        case 'promo1':
        case 'promo0': {
          const wantPromo = i.customId === 'promo1';
          const mv = legal.find((m) => m.from === sel.from && m.to === sel.to && m.promo === wantPromo);
          return mv ? proposeMove(mv) : reset();
        }

        case 'dtype':
          if (!dropTypesOf(legal).has(num)) return reset();
          game.stage = 'dropfile';
          game.sel = { dropType: num };
          return refresh();

        case 'dfile':
          game.stage = 'droprank';
          game.sel = { dropType: sel.dropType, file: num };
          return refresh();

        case 'drank': {
          const mv = legal.find((m) => m.drop === sel.dropType && m.to === num * 9 + sel.file);
          return mv ? proposeMove(mv) : reset();
        }

        case 'confirm': {
          // 確認画面を出したときと同じ局面で、まだ合法な手のときだけ指す
          const mv = core.findLegalByUsi(legal, sel.usi);
          if (!mv || sel.ply !== g.moves.length) return reset();
          return commitMove(i, mv);
        }

        case 'cancel':
          return reset();

        case 'back': {
          const prev = { dest: 'pick', droptype: 'pick', dropfile: 'droptype', droprank: 'dropfile' };
          if (game.stage === 'promote') {
            game.stage = 'dest';
            game.sel = { from: sel.from };
          } else if (prev[game.stage]) {
            game.stage = prev[game.stage];
            game.sel = game.stage === 'dropfile' ? { dropType: sel.dropType } : {};
          }
          return refresh();
        }

        default:
          return undefined;
      }
    } catch (err) {
      console.error('[shogi] interaction error:', err);
    }
  });

  // 対局の開始・復元時にも、最初の手番の人へ通知する
  notifyTurn().catch(() => {});

  collector.on('end', async (_collected, reason) => {
    // 終わった対局（終局・投了・時間切れ・メッセージ削除など）は保存データから消す
    activeIds.delete(message.id);
    sessions.remove(GAME_ID, message.id);
    await clearNotify();

    if (game.ended) {
      // 再戦できる時間（無操作タイムアウトまで）が過ぎたら、結果画面のボタンを消す
      await message.edit({ components: [] }).catch(() => {});
      return;
    }
    if (reason !== 'idle') return;
    game.ended = true;
    try {
      const text = game.ranked
        ? settle(game, { winner: 1 - game.game.turn, reason: 'timeout' }) // 手番の人が時間切れ負け
        : '⌛ 一定時間操作がなかったため、対局を終了しました。(Bot戦のため記録なし)';
      await message.edit(buildResult(game, text, { rematch: false }));
    } catch (err) {
      console.error('[shogi] timeout error:', err);
    }
  });
}

// 保存されている対局を1つ復元する
async function restoreOne(client, s) {
  let shogi;
  try {
    if (!isValidSession(s)) throw new Error('形式が正しくありません');
    shogi = new core.ShogiGame(s.moves); // 指し手を最初から再生して盤面を戻す（不正な手があれば例外）
  } catch (err) {
    console.warn(`[shogi] 保存データを復元できないため破棄しました (message ${s.messageId}): ${err.message}`);
    sessions.remove(GAME_ID, s.messageId);
    return;
  }

  let message;
  try {
    const channel = await client.channels.fetch(s.channelId);
    message = await channel.messages.fetch(s.messageId);
  } catch (err) {
    if (GONE_CODES.has(err.code)) {
      console.log(`[shogi] 対局のメッセージが見つからないため破棄しました (message ${s.messageId})`);
      sessions.remove(GAME_ID, s.messageId);
      return;
    }
    throw err; // 一時的な通信エラーなどは保存データを残す（次回の起動でもう一度試す）
  }

  if (Date.now() - (s.updatedAt ?? 0) > SESSION_STALE_MS) {
    sessions.remove(GAME_ID, s.messageId);
    await message
      .edit({
        content: '⌛ Botの再起動から長い時間がたったため、この対局は中断されました。(レートは変動しません)',
        components: [],
      })
      .catch(() => {});
    return;
  }

  const game = {
    game: shogi,
    players: s.players,
    ranked: s.ranked,
    level: s.level ?? 'normal',
    guildId: s.guildId ?? null,
    events: [],
    note: '♻️ Botが再起動したため、対局を復元しました。続きから遊べます。',
    busy: false,
    ended: false,
    notifyMessageId: s.notifyMessageId ?? null,
    ...newUiState(),
  };

  // Botが考えている途中で再起動した場合は、Botの手から再開する
  let outcome = shogi.outcome();
  if (!outcome && game.players[shogi.turn].isAi) outcome = await aiTurn(game);
  if (outcome) {
    sessions.remove(GAME_ID, s.messageId);
    await message.edit(buildResult(game, settle(game, outcome), { rematch: false }));
    return;
  }

  await message.edit(buildPlayMessage(game));
  startSession(game, message);
  console.log(`[shogi] 対局を復元しました (message ${s.messageId})`);
}

// Bot の起動後（ready）に index.js から呼ばれる
async function restoreSessions(client) {
  const saved = sessions.list(GAME_ID);
  if (saved.length === 0) return;
  console.log(`[shogi] 保存されている ${saved.length} 件の対局を復元します...`);

  for (const s of saved) {
    if (activeIds.has(s.messageId) || restoringIds.has(s.messageId)) continue;
    restoringIds.add(s.messageId);
    try {
      await restoreOne(client, s);
    } catch (err) {
      console.error(`[shogi] 対局の復元に失敗しました (message ${s.messageId}):`, err);
    } finally {
      restoringIds.delete(s.messageId);
    }
  }
}

// ---------- コマンド本体 ----------
// 対戦申し込みが承諾されたら、保存された設定から対局を組み立てて開始する
// （申し込みは utils/challenge.js が保存し、ボタンは index.js 経由でここに届く）
registerStarter(GAME_ID, async (rec, i) => {
  const game = createGame({ players: rec.players, ranked: true, level: rec.level, guildId: rec.guildId });
  await i.update(buildPlayMessage(game));
  startSession(game, i.message);
});

module.exports = {
  data: new SlashCommandBuilder()
    .setName('shogi')
    .setDescription('将棋で対戦します（Botを指定するとやねうら王と対局）')
    .addUserOption((o) =>
      o.setName('opponent').setDescription('対戦相手（Botを指定するとBot戦）').setRequired(true),
    )
    .addStringOption((o) =>
      o
        .setName('level')
        .setDescription('Botの強さ（Bot戦のみ・省略時は普通）')
        .addChoices(
          { name: '弱い', value: 'easy' },
          { name: '普通', value: 'normal' },
          { name: '強い', value: 'hard' },
        ),
    ),

  restoreSessions,

  async execute(interaction) {
    const opponent = interaction.options.getUser('opponent', true);
    const level = interaction.options.getString('level') ?? 'normal';
    const challenger = interaction.user;

    if (opponent.id === challenger.id) {
      return interaction.reply({ content: '自分自身とは対戦できません。', flags: MessageFlags.Ephemeral });
    }

    const vsAi = opponent.bot;
    if (vsAi && !getEngine().configured) {
      return interaction.reply({
        content: 'Bot戦に使う将棋エンジン（やねうら王）が設定されていないため、現在はBot戦を利用できません。',
        flags: MessageFlags.Ephemeral,
      });
    }

    const opponentMember = interaction.options.getMember('opponent');
    const challengerEntry = {
      id: challenger.id,
      displayName: interaction.member?.displayName ?? challenger.globalName ?? challenger.username,
      isAi: false,
    };
    const opponentEntry = {
      id: opponent.id,
      displayName: opponentMember?.displayName ?? opponent.globalName ?? opponent.username,
      isAi: vsAi,
    };

    // 先手はランダム
    const challengerIsBlack = Math.random() < 0.5;
    const game = createGame({
      players: challengerIsBlack
        ? { [BLACK]: challengerEntry, [WHITE]: opponentEntry }
        : { [BLACK]: opponentEntry, [WHITE]: challengerEntry },
      ranked: !vsAi,
      level,
      guildId: interaction.guildId ?? null,
    });

    if (vsAi) {
      // Bot戦: 申し込みなしで即開始。エンジンの起動に時間がかかるので先に応答しておく
      await interaction.deferReply();
      if (!(await getEngine().ensureStarted())) {
        return interaction.editReply('将棋エンジン（やねうら王）を起動できなかったため、Bot戦を開始できませんでした。しばらくしてからもう一度お試しください。');
      }
      // Botが先手なら先に指す。この時点で終局（Botの投了）になることもある
      const outcome = game.players[game.game.turn].isAi ? await aiTurn(game) : null;
      if (outcome) {
        await interaction.editReply(buildResult(game, settle(game, outcome), { rematch: false }));
        return undefined;
      }
      await interaction.editReply(buildPlayMessage(game));
      const message = await interaction.fetchReply();
      startSession(game, message);
    } else {
      // 人間戦: 申し込みを出して終わる。承諾されたら registerStarter 側で対局が始まる
      // （申し込みは保存されるため、5分を過ぎても・再起動をまたいでも応答できる）
      await issueChallenge(interaction, {
        gameId: GAME_ID,
        opponent,
        players: game.players,
        level,
        guildId: interaction.guildId ?? null,
      });
    }
    return undefined;
  },
};
