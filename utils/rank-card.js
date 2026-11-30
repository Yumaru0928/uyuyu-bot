'use strict';

// /rank のランクカード画像（ProBot 風）。
// アバター・ユーザー名・サーバー内順位・レベル・XP 進捗バーを1枚に描く。
// @napi-rs/canvas が読み込めない環境では null を返し、呼び出し側はテキストにフォールバックする。

const path = require('node:path');

let createCanvas = null;
let loadImage = null;
let GlobalFonts = null;
try {
  ({ createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas'));
  try {
    GlobalFonts.registerFromPath(path.join(__dirname, '..', 'fonts', 'MPLUSRounded1c-Regular.ttf'), 'MPLUSRounded1c');
    GlobalFonts.registerFromPath(path.join(__dirname, '..', 'fonts', 'MPLUSRounded1c-Bold.ttf'), 'MPLUSRounded1c-Bold');
  } catch {
    // フォントが無い場合は既定フォントで描く
  }
} catch {
  createCanvas = null;
}

const FONT = '"MPLUSRounded1c",sans-serif';
const FONT_BOLD = '"MPLUSRounded1c-Bold",sans-serif';

const WIDTH = 934;
const HEIGHT = 282;
const STYLE = {
  background: '#23272e',
  panel: '#2b3038',
  accent: '#ffb020', // うゆゆゴールド
  textMain: '#ffffff',
  textSub: '#b9bbbe',
  textWeak: '#8e9297',
  barTrack: '#484f58',
};

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function withCommas(n) {
  return String(Math.max(0, Math.floor(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 長い名前をバーの幅に収まるまで縮める */
function fitFontSize(ctx, text, maxWidth, startSize, family) {
  let size = startSize;
  while (size > 18) {
    ctx.font = `${size}px ${family}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  }
  return size;
}

/**
 * ランクカードを描いて PNG バッファを返す。canvas が使えない場合は null。
 * @param {{ username: string, avatarURL: string|null, rank: number|null,
 *           level: number, xpIntoLevel: number, xpNeeded: number, totalXp: number }} info
 */
async function buildRankCard(info) {
  if (!createCanvas) return null;
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');

  // 背景
  ctx.fillStyle = STYLE.background;
  roundRect(ctx, 0, 0, WIDTH, HEIGHT, 24);
  ctx.fill();
  // 下部のアクセントライン
  ctx.fillStyle = STYLE.accent;
  roundRect(ctx, 0, HEIGHT - 10, WIDTH, 10, 5);
  ctx.fill();

  // アバター（円形クリップ）
  const avatarCx = 150;
  const avatarCy = HEIGHT / 2;
  const avatarR = 92;
  let avatarDrawn = false;
  if (info.avatarURL && loadImage) {
    try {
      const img = await loadImage(info.avatarURL);
      ctx.save();
      ctx.beginPath();
      ctx.arc(avatarCx, avatarCy, avatarR, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(img, avatarCx - avatarR, avatarCy - avatarR, avatarR * 2, avatarR * 2);
      ctx.restore();
      avatarDrawn = true;
    } catch {
      avatarDrawn = false;
    }
  }
  if (!avatarDrawn) {
    ctx.fillStyle = STYLE.panel;
    ctx.beginPath();
    ctx.arc(avatarCx, avatarCy, avatarR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = STYLE.textMain;
    ctx.font = `92px ${FONT_BOLD}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((info.username || '?').slice(0, 1).toUpperCase(), avatarCx, avatarCy + 4);
  }
  // アバターのリング
  ctx.strokeStyle = STYLE.accent;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(avatarCx, avatarCy, avatarR + 2, 0, Math.PI * 2);
  ctx.stroke();

  const left = 285;
  const right = WIDTH - 45;

  // ユーザー名
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = STYLE.textMain;
  const nameSize = fitFontSize(ctx, info.username || 'unknown', 380, 46, FONT_BOLD);
  ctx.font = `${nameSize}px ${FONT_BOLD}`;
  ctx.fillText(info.username || 'unknown', left, 108);

  // RANK / LEVEL（右上）
  ctx.textAlign = 'right';
  ctx.fillStyle = STYLE.textWeak;
  ctx.font = `24px ${FONT}`;
  const rankLabel = info.rank ? `#${info.rank}` : '#-';
  ctx.fillText('RANK', right - ctx.measureText(rankLabel).width - 118, 74);
  ctx.fillText('LEVEL', right - ctx.measureText(String(info.level)).width - 118, 122);
  ctx.fillStyle = STYLE.textMain;
  ctx.font = `44px ${FONT_BOLD}`;
  ctx.fillText(rankLabel, right, 78);
  ctx.fillText(String(info.level), right, 126);

  // XP バー
  const barX = left;
  const barY = 168;
  const barW = right - barX;
  const barH = 38;
  const ratio = info.xpNeeded > 0 ? Math.min(1, Math.max(0, info.xpIntoLevel / info.xpNeeded)) : 0;
  ctx.fillStyle = STYLE.barTrack;
  roundRect(ctx, barX, barY, barW, barH, barH / 2);
  ctx.fill();
  if (ratio > 0) {
    ctx.fillStyle = STYLE.accent;
    roundRect(ctx, barX, barY, Math.max(barH, barW * ratio), barH, barH / 2);
    ctx.fill();
  }

  // バー下のテキスト： 左に合計 XP、右に「現在 / 次レベルまで」
  ctx.textAlign = 'left';
  ctx.fillStyle = STYLE.textSub;
  ctx.font = `24px ${FONT}`;
  ctx.fillText(`合計 ${withCommas(info.totalXp)} XP`, barX, barY + barH + 38);
  ctx.textAlign = 'right';
  ctx.fillText(
    `${withCommas(info.xpIntoLevel)} / ${withCommas(info.xpNeeded)} XP`,
    right,
    barY + barH + 38
  );

  return canvas.toBuffer('image/png');
}

module.exports = { buildRankCard };
