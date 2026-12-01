'use strict';

// ゲーム共通の「対戦申し込み」ヘルパー。
// どの対戦コマンドからでも、承諾/辞退の流れをそのまま使い回せます。
//
// 仕組み（旧方式のコレクター待ちをやめ、保存＋常駐ハンドラ方式に変更）:
//   ・issueChallenge() が申し込みメッセージを出し、内容を utils/pending-challenges.js に
//     保存してすぐに戻る。時間切れで申し込みが死ぬことはない。
//   ・承諾/辞退のボタンは index.js の InteractionCreate から handleButton() に回される。
//     記録を引いて処理するため、Bot の再起動をまたいでも応答できる。
//   ・各ゲームは registerStarter(gameId, fn) で「承諾されたら対局を始める関数」を登録する。
//     fn には (記録, ボタンの interaction) が渡る。interaction.update() で申し込みメッセージを
//     ゲーム画面に切り替え、interaction.message に対してセッションを張ること。
//   ・有効期限は TTL_MS（24時間）。期限切れは、押されたときの案内と、起動時＋1時間ごとの
//     掃除（startSweeper）でメッセージを「取り消し」表示に更新して片付ける。

const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} = require('discord.js');

const pending = require('./pending-challenges');
const { GAMES } = require('./games');

const ACCEPT_ID = 'challenge:accept';
const DECLINE_ID = 'challenge:decline';
const TTL_MS = 24 * 60 * 60 * 1000; // 申し込みの有効期限

const starters = new Map();

/** 承諾されたときに対局を始める関数をゲームごとに登録する */
function registerStarter(gameId, fn) {
  starters.set(gameId, fn);
}

/** その customId が申し込みボタンかどうか（index.js の振り分け用） */
function isChallengeButton(customId) {
  return customId === ACCEPT_ID || customId === DECLINE_ID;
}

const isExpired = (rec, now = Date.now()) => now - (rec.createdAt ?? 0) > TTL_MS;

const timeoutText = (rec) =>
  `<@${rec.opponentId}> さんからの応答がなかったため、対戦申し込みを取り消しました。`;

/**
 * 対戦申し込みのメッセージを出して記録を保存し、すぐに戻る。
 * @param {import('discord.js').Interaction} interaction 返信に使う interaction（未応答であること）
 * @param {object} opts
 * @param {string} opts.gameId                 utils/games.js のキー
 * @param {{id:string}} opts.opponent          指名された相手
 * @param {object} opts.players                対局の players（先手・後手の割り当て済み）
 * @param {string} [opts.level]                対局の再構築に必要な設定
 * @param {string|null} [opts.guildId]
 * @returns {Promise<import('discord.js').Message>} 申し込みメッセージ
 */
async function issueChallenge(interaction, { gameId, opponent, players, level, guildId }) {
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(ACCEPT_ID).setLabel('受ける').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(DECLINE_ID).setLabel('辞退').setStyle(ButtonStyle.Secondary),
  );

  await interaction.reply({
    content:
      `<@${opponent.id}> さん、<@${interaction.user.id}> さんから**${GAMES[gameId].label}**の対戦申し込みです！\n` +
      '承諾しますか？',
    components: [row],
  });
  const message = await interaction.fetchReply();

  pending.put(message.id, {
    gameId,
    channelId: message.channelId ?? interaction.channelId ?? null,
    challengerId: interaction.user.id,
    opponentId: opponent.id,
    players,
    level: level ?? 'normal',
    guildId: guildId ?? null,
    createdAt: Date.now(),
  });
  return message;
}

/**
 * 申し込みボタン（受ける/辞退）の処理。index.js の InteractionCreate から呼ばれる。
 * @param {import('discord.js').ButtonInteraction} interaction
 */
async function handleButton(interaction) {
  const message = interaction.message;
  const rec = message ? pending.get(message.id) : null;

  if (!rec) {
    await interaction
      .reply({
        content: 'この対戦申し込みは、すでに処理されたか取り消されています。',
        flags: MessageFlags.Ephemeral,
      })
      .catch(() => {});
    return;
  }

  if (interaction.user.id !== rec.opponentId) {
    await interaction
      .reply({
        content: '対戦相手として指名された人だけが操作できます。',
        flags: MessageFlags.Ephemeral,
      })
      .catch(() => {});
    return;
  }

  if (isExpired(rec)) {
    pending.remove(message.id);
    await interaction.update({ content: timeoutText(rec), components: [] }).catch(() => {});
    return;
  }

  if (interaction.customId === DECLINE_ID) {
    pending.remove(message.id);
    await interaction
      .update({ content: `<@${rec.opponentId}> さんは対戦を辞退しました。`, components: [] })
      .catch(() => {});
    return;
  }

  // 承諾: 二重開始を防ぐため、先に記録を消してから対局を始める
  const starter = starters.get(rec.gameId);
  pending.remove(message.id);
  if (!starter) {
    await interaction
      .reply({
        content: '対局を開始できませんでした。お手数ですが、もう一度コマンドから申し込んでください。',
        flags: MessageFlags.Ephemeral,
      })
      .catch(() => {});
    return;
  }
  await starter(rec, interaction);
}

/**
 * 期限切れの申し込みを片付ける。メッセージを編集できる環境では「取り消し」表示に更新し、
 * 編集できない環境（ユーザーインストール先のDMなど）では記録だけ消す。
 * @returns {Promise<number>} 片付けた件数
 */
async function sweepExpired(client, now = Date.now()) {
  let removed = 0;
  for (const rec of pending.list()) {
    if (!isExpired(rec, now)) continue;
    pending.remove(rec.messageId);
    removed += 1;
    try {
      const channel = await client.channels.fetch(rec.channelId);
      const msg = await channel.messages.fetch(rec.messageId);
      await msg.edit({ content: timeoutText(rec), components: [] });
    } catch {
      // メッセージを編集できない場合は記録だけ消して終わる
    }
  }
  return removed;
}

/** 起動時に1回＋1時間ごとに期限切れの掃除を回す */
function startSweeper(client) {
  const run = () =>
    sweepExpired(client).catch((error) =>
      console.error('[challenge] 期限切れの掃除に失敗しました:', error.message),
    );
  run();
  const timer = setInterval(run, 60 * 60 * 1000);
  timer.unref?.();
  return timer;
}

module.exports = {
  issueChallenge,
  handleButton,
  registerStarter,
  isChallengeButton,
  sweepExpired,
  startSweeper,
  ACCEPT_ID,
  DECLINE_ID,
  TTL_MS,
};
