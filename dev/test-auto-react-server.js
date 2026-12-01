'use strict';

// Auto-React のサーバー全体無効化（guildConfig.disableAutoReactAll）の検証。
// ・全体OFFなら、どのチャンネルでもリアクションが付かない
// ・チャンネル単位の無効化リストは全体OFF中も保持され、全体を解除すると再び効く
// ・/disable-auto-react-server と /enable-auto-react-server がフラグを切り替える
//
// config-channels.json は実ファイルを読み書きするため、元の内容を退避して最後に戻す。

const assert = require('node:assert');
const fs = require('node:fs');
const { getChannelConfig, updateChannelConfig, ensureGuildConfig, FILE_PATH } = require('../utils/channel-config.js');
const sendUyuyu = require('../events/send-uyuyu.js');
const disableServer = require('../commands/moderation/disable-auto-react-server.js');
const enableServer = require('../commands/moderation/enable-auto-react-server.js');

const GUILD = 'guild-auto-react-test';
const originalRandom = Math.random;

let passed = 0;
function ok(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      console.log(`  ✓ ${name}`);
    });
}

// リアクションを記録する偽メッセージ
function fakeMessage(channelId, content = 'うゆゆ') {
  const reacted = [];
  return {
    author: { bot: false, id: 'user-test' },
    guild: { id: GUILD },
    channel: { id: channelId },
    content,
    reacted,
    async react(emoji) {
      reacted.push(emoji);
      return {};
    },
  };
}

// 返信を記録する偽インタラクション（GitHub自動コミットは持たない）
function fakeInteraction() {
  const replies = [];
  return {
    guildId: GUILD,
    channel: { id: 'ch1' },
    client: {},
    replies,
    async reply(payload) {
      replies.push(payload);
      return {};
    },
  };
}

function setGuildConfig(mutator) {
  updateChannelConfig(data => {
    mutator(ensureGuildConfig(data, GUILD));
  });
}

function clearGuildConfig() {
  updateChannelConfig(data => {
    delete data[GUILD];
  });
}

async function main() {
  const originalRaw = fs.existsSync(FILE_PATH) ? fs.readFileSync(FILE_PATH, 'utf8') : null;
  // rolling（3%）に変化させないよう乱数を固定する
  Math.random = () => 0.5;
  try {
    await ok('コマンド名と必要権限がチャンネル版と同じ流儀', () => {
      const { PermissionFlagsBits } = require('discord.js');
      assert.strictEqual(disableServer.data.name, 'disable-auto-react-server');
      assert.strictEqual(enableServer.data.name, 'enable-auto-react-server');
      assert.strictEqual(disableServer.data.default_member_permissions, String(PermissionFlagsBits.ManageChannels));
      assert.strictEqual(enableServer.data.default_member_permissions, String(PermissionFlagsBits.ManageChannels));
    });

    await ok('設定が無いギルドではキーワード発言にリアクションが付く', async () => {
      clearGuildConfig();
      const message = fakeMessage('ch1');
      await sendUyuyu.execute(message);
      assert.strictEqual(message.reacted.length, 1);
    });

    await ok('キーワードを含まない発言には付かない', async () => {
      const message = fakeMessage('ch1', 'こんにちは');
      await sendUyuyu.execute(message);
      assert.strictEqual(message.reacted.length, 0);
    });

    await ok('チャンネル単位の無効化は従来どおり効く', async () => {
      setGuildConfig(gc => {
        gc.disableAutoReact = ['ch1'];
      });
      const off = fakeMessage('ch1');
      await sendUyuyu.execute(off);
      assert.strictEqual(off.reacted.length, 0);
      const on = fakeMessage('ch2');
      await sendUyuyu.execute(on);
      assert.strictEqual(on.reacted.length, 1);
    });

    await ok('全体OFFなら全チャンネルで付かない', async () => {
      setGuildConfig(gc => {
        gc.disableAutoReactAll = true;
      });
      for (const channelId of ['ch1', 'ch2', 'ch3']) {
        const message = fakeMessage(channelId);
        await sendUyuyu.execute(message);
        assert.strictEqual(message.reacted.length, 0, `${channelId} に付かない`);
      }
    });

    await ok('/disable-auto-react-server でフラグが立ち、2回目は「既に」と返る', async () => {
      clearGuildConfig();
      const first = fakeInteraction();
      await disableServer.execute(first);
      assert.strictEqual(getChannelConfig()[GUILD].disableAutoReactAll, true);
      assert.ok(first.replies[0].content.includes('全体で無効化しました'));

      const second = fakeInteraction();
      await disableServer.execute(second);
      assert.ok(second.replies[0].content.includes('既に全体で無効化されています'));
    });

    await ok('/enable-auto-react-server でフラグが消え、2回目は「既に有効」と返る', async () => {
      const first = fakeInteraction();
      await enableServer.execute(first);
      assert.strictEqual(getChannelConfig()[GUILD].disableAutoReactAll, undefined);
      assert.ok(first.replies[0].content.includes('解除しました'));

      const second = fakeInteraction();
      await enableServer.execute(second);
      assert.ok(second.replies[0].content.includes('既に有効'));
    });

    await ok('全体OFF→解除のあいだもチャンネル単位リストは保持され、解除後に再び効く', async () => {
      clearGuildConfig();
      setGuildConfig(gc => {
        gc.disableAutoReact = ['ch1'];
      });
      await disableServer.execute(fakeInteraction());
      assert.deepStrictEqual(getChannelConfig()[GUILD].disableAutoReact, ['ch1']);
      await enableServer.execute(fakeInteraction());
      assert.deepStrictEqual(getChannelConfig()[GUILD].disableAutoReact, ['ch1']);

      const off = fakeMessage('ch1');
      await sendUyuyu.execute(off);
      assert.strictEqual(off.reacted.length, 0);
      const on = fakeMessage('ch2');
      await sendUyuyu.execute(on);
      assert.strictEqual(on.reacted.length, 1);
    });
  } finally {
    Math.random = originalRandom;
    // config-channels.json を元の内容に戻す（無かった場合は消す）
    if (originalRaw === null) {
      if (fs.existsSync(FILE_PATH)) fs.unlinkSync(FILE_PATH);
    } else {
      fs.writeFileSync(FILE_PATH, originalRaw, 'utf8');
    }
  }

  console.log(`test-auto-react-server: ${passed} 件すべて成功`);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
