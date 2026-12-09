/* ================================================================
 * Board —— 超大高对比度单词牌（跑酷 / 靶场共用）
 * 1024×512 离屏 Canvas；牌宽 2.4~2.8 单位，明显宽于 1.5 的木箱；
 * 每帧 quaternion.copy(camera.quaternion) 严格朝向相机。
 * ================================================================ */
import { THREE_ } from './SceneManager.js';

const TEX_W = 1024, TEX_H = 512;
/* 水平锁定用的临时量（避免每帧 new） */
const _bp = new THREE_.Vector3();
const _bq = new THREE_.Quaternion();
const _bq2 = new THREE_.Quaternion();
const _up = new THREE_.Vector3(0, 1, 0);
const cache = {};

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/* 双行短句（S2 电台）自动折行 */
function wrapLines(g, text, maxW) {
  const words = String(text).split(' ');
  const lines = []; let cur = '';
  words.forEach((w) => {
    const t = cur ? cur + ' ' + w : w;
    if (g.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
  });
  if (cur) lines.push(cur);
  return lines.slice(0, 2);
}

export function boardTexture(word, gold) {
  const key = (word && (word.id || word.en)) + (gold ? ':g' : '');
  if (cache[key]) return cache[key];
  const c = document.createElement('canvas');
  c.width = TEX_W; c.height = TEX_H;
  const g = c.getContext('2d');

  const border = gold ? '#FFD24A' : '#4FE3FF';
  // 底板：黑曜石磨砂
  g.fillStyle = 'rgba(8, 13, 24, 0.94)';
  roundRect(g, 8, 8, TEX_W - 16, TEX_H - 60, 34);
  g.fill();
  // 发光边框
  g.lineWidth = 12;
  g.strokeStyle = border;
  g.shadowColor = border; g.shadowBlur = 26;
  roundRect(g, 8, 8, TEX_W - 16, TEX_H - 60, 34);
  g.stroke();
  g.shadowBlur = 0;
  // 底部指向箱子的倒三角
  g.fillStyle = border;
  g.beginPath();
  g.moveTo(TEX_W / 2 - 44, TEX_H - 54);
  g.lineTo(TEX_W / 2 + 44, TEX_H - 54);
  g.lineTo(TEX_W / 2, TEX_H - 6);
  g.closePath(); g.fill();

  // 英文：超大加粗纯白 + 黑描边
  const en = String(word.en || '').toUpperCase();
  let size = 140;
  g.font = '900 ' + size + 'px "Arial Black", "Trebuchet MS", sans-serif';
  let lines = wrapLines(g, en, TEX_W - 120);
  while (lines.length > 1 && size > 84) {
    size -= 12;
    g.font = '900 ' + size + 'px "Arial Black", "Trebuchet MS", sans-serif';
    lines = wrapLines(g, en, TEX_W - 120);
  }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const enH = size * 1.1 * lines.length;
  const top = (TEX_H - 60 - enH - 130) / 2 + 22;
  lines.forEach((ln, i) => {
    const y = top + size * 0.55 + i * size * 1.1;
    g.lineWidth = 12; g.strokeStyle = '#000'; g.lineJoin = 'round';
    g.strokeText(ln, TEX_W / 2, y);
    g.fillStyle = '#FFFFFF';
    g.fillText(ln, TEX_W / 2, y);
  });

  // 中文：高饱和亮金
  g.font = '900 96px "PingFang SC", "Microsoft YaHei", "Heiti SC", sans-serif';
  const zh = String(word.zh || '');
  g.lineWidth = 8; g.strokeStyle = '#000';
  g.strokeText(zh, TEX_W / 2, TEX_H - 116);
  g.fillStyle = '#FFD24A';
  g.fillText(zh, TEX_W / 2, TEX_H - 116);

  const tex = new THREE_.CanvasTexture(c);
  tex.colorSpace = THREE_.SRGBColorSpace;
  tex.anisotropy = 4;
  cache[key] = tex;
  return tex;
}

export class Board {
  constructor(width) {
    this.w = width || 2.6;
    this.mesh = new THREE_.Mesh(
      new THREE_.PlaneGeometry(this.w, this.w * 0.5),
      new THREE_.MeshBasicMaterial({ transparent: true, depthTest: true })
    );
    this.word = null;
    this.pulse = 0;
  }
  setWord(word, gold) {
    const key = word && (word.id || word.en);
    if (key === this._key) return;
    this._key = key;
    this.word = word;
    this.mesh.material.map = word ? boardTexture(word, gold) : null;
    this.mesh.material.needsUpdate = true;
  }
  /* 目标词：金色呼吸流光 + 1.12x；子弹时间：进一步锐化 */
  update(camera, t, isTarget, bulletTime) {
    /* 只取水平偏航：词牌永远竖直、文字不跟着无人机侧倾歪掉 */
    this.mesh.getWorldPosition(_bp);
    const yaw = Math.atan2(camera.position.x - _bp.x, camera.position.z - _bp.z);
    _bq.setFromAxisAngle(_up, yaw);
    if (this.mesh.parent) {
      this.mesh.parent.getWorldQuaternion(_bq2);
      _bq.premultiply(_bq2.invert());
    }
    this.mesh.quaternion.copy(_bq);
    const base = isTarget ? 1.12 + Math.sin(t * 6) * 0.03 : 1;
    const s = base * (bulletTime ? 1.06 : 1);
    this.mesh.scale.set(s, s, s);
    this.mesh.material.opacity = bulletTime ? 1 : 0.97;
  }
}
