'use strict';

// guild-greeting.js
// Bot が新しいサーバーに参加したとき、システムチャンネル（welcome チャンネル）へ
// 簡単な紹介と DM の仕様を投稿する共通処理。
//
// ・投稿先は guild.systemChannel のみ。無いサーバーでは何もしない。
// ・GuildCreate は Bot の再起動時にも既存サーバー分が発火するため、
//   「Bot が参加してから間もない」サーバーにだけ投稿して誤爆を防ぐ。
// ・権限不足や送信失敗では例外を投げず、静かに諦める。

const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');

const SITE_URL = 'https://uyuyu-bot.onrender.com/';

// 参加直後とみなす時間（この間に再起動があっても投稿は1回だけになるよう、
// 投稿したサーバーはメモリ上で記録する）
const JOIN_WINDOW_MS = 10 * 60 * 1000;
const greetedGuilds = new Set();

/** 参加直後かどうか（joinedTimestamp が無い・古い・未来なら false） */
function shouldGreet(joinedTimestamp, now = Date.now()) {
  if (typeof joinedTimestamp !== 'number' || !Number.isFinite(joinedTimestamp)) return false;
  const age = now - joinedTimestamp;
  return age >= 0 && age <= JOIN_WINDOW_MS;
}

/** 導入時あいさつの Embed を作る */
function createGreetingEmbed() {
  return new EmbedBuilder()
    .setTitle('導入ありがとうございます！')
    .setDescription(
      [
        'はじめまして、**うゆゆBot** です。このサーバーで使えるようになりました。',
        '',
        '🎮 **できること**',
        'オセロ・将棋・四目並べなどの対戦ゲーム、Webで遊べる三人麻雀、ガチャと絵文字図鑑、レベル機能など、雑談サーバー向けの機能がいろいろあります。',
        `詳しくは[公式サイト](${SITE_URL})を見てね。`,
        '',
        '📩 **DMについて**',
        '・アップデート情報などを、サーバー所有者の方へDMでお届けすることがあります',
        '・このBotへのDMは、サポート窓口として中の人が確認して対応しています',
        '',
        '困ったことがあれば、気軽にBotへDMしてください。',
      ].join('\n'),
    )
    .setFooter({ text: 'うゆゆBot' });
}

/**
 * 参加直後のサーバーなら、システムチャンネルへあいさつを投稿する。
 * 投稿したら true、しなかったら false。例外は投げない。
 * now はテスト用に差し替えられる。
 */
async function greetGuild(guild, now = Date.now()) {
  if (!guild) return false;
  if (greetedGuilds.has(guild.id)) return false;

  const me = guild.members?.me ?? null;
  if (!shouldGreet(me?.joinedTimestamp, now)) return false;

  const channel = guild.systemChannel ?? null;
  if (!channel || typeof channel.send !== 'function') return false;

  if (me && typeof channel.permissionsFor === 'function') {
    const perms = channel.permissionsFor(me);
    if (perms && !(perms.has(PermissionFlagsBits.ViewChannel) && perms.has(PermissionFlagsBits.SendMessages))) {
      return false;
    }
  }

  try {
    await channel.send({ embeds: [createGreetingEmbed()] });
  } catch {
    return false;
  }
  greetedGuilds.add(guild.id);
  return true;
}

module.exports = { JOIN_WINDOW_MS, shouldGreet, createGreetingEmbed, greetGuild };
