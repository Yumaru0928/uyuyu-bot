'use strict';

// スティッキーメッセージの再投稿イベント。
// 設定のあるチャンネルで人間のメッセージが投稿されたら、スティッキーを最下部へ送り直す。
// 連投されても暴れないよう、チャンネルごとにクールダウンと遅延タイマーを持つ。

const { Events, ChannelType } = require('discord.js');
const sticky = require('../utils/sticky.js');

// チャンネルごとの実行時状態（再起動で消えてよいものだけ）
const runtime = new Map(); // channelId -> { lastPostedAt: number, timer: Timeout|null, running: boolean }

function getRuntime(channelId) {
  let rt = runtime.get(channelId);
  if (!rt) {
    rt = { lastPostedAt: 0, timer: null, running: false };
    runtime.set(channelId, rt);
  }
  return rt;
}

async function repost(channel, rt) {
  if (rt.running) return;
  rt.running = true;
  try {
    const sent = await sticky.sendSticky(channel);
    if (sent) rt.lastPostedAt = Date.now();
  } catch (error) {
    // 権限不足（送信・履歴閲覧など）やチャンネル削除時は静かに諦める。毎回ログを出すと荒れるので出さない
    if (process.env.STICKY_DEBUG === '1') console.error('[sticky] 再投稿に失敗しました:', error.message);
  } finally {
    rt.running = false;
  }
}

module.exports = {
  name: Events.MessageCreate,
  async execute(message) {
    if (!message.guild || !message.channel) return;
    // テキストチャンネルとアナウンスチャンネルだけが対象（スレッド内では動かさない）
    if (message.channel.type !== ChannelType.GuildText && message.channel.type !== ChannelType.GuildAnnouncement) return;

    const entry = sticky.getSticky(message.channel.id);
    const handled = sticky.shouldHandleMessage({
      authorId: message.author?.id,
      authorIsBot: Boolean(message.author?.bot),
      isWebhook: Boolean(message.webhookId),
      messageId: message.id,
      sticky: entry,
    });
    if (!handled) return;

    const rt = getRuntime(message.channel.id);
    if (rt.timer) return; // 既に再投稿が予約されている（連投は1回にまとめる）

    const wait = sticky.repostWaitMs(Date.now(), rt.lastPostedAt);
    if (wait <= 0) {
      await repost(message.channel, rt);
    } else {
      rt.timer = setTimeout(() => {
        rt.timer = null;
        // 予約中に設定が解除されていたら送らない
        if (sticky.getSticky(message.channel.id)) {
          repost(message.channel, rt).catch(() => {});
        }
      }, wait);
      rt.timer.unref?.();
    }
  },
};
