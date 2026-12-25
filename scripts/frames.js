#!/usr/bin/env node
/* evolve-compiler · 帧回喂（frames）：把某个时刻的 FrameDesc 打成 JSON / 摘要，给人和 AI agent 看
 *
 * 用法:
 *   node scripts/frames.js <ir.json>                       # 均匀取 5 帧，打摘要
 *   node scripts/frames.js <ir.json> --at 0,500,1000       # 指定时刻（ms）
 *   node scripts/frames.js <ir.json> --at 0,500 --json     # 机器可读：{ v, ir, frames: [...] }
 *   node scripts/frames.js <ir.json> --count 9             # 均匀 9 帧（--at 优先）
 *   node scripts/frames.js <ir.json> --json                # 整份 FrameDesc（units 全字段）
 *
 * 说明：这就是 2026「让 agent 看渲染出来的帧」说的那一步——纯数据、无浏览器、零依赖。
 *   FrameDesc 是唯一真相源 `renderFrame(ir, t)` 的输出，和 HTML/SVG 后端消费的是同一份数据
 *   （所以看到什么，画出来的就是什么）。
 * 退出码: 0 成功 · 2 用法/读文件错。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const core = require(path.join(ROOT, 'src', 'core', 'render.js'));

function opt(name, dflt) {
  const i = process.argv.indexOf(name);
  return i < 0 ? dflt : process.argv[i + 1];
}

const args = process.argv.slice(2);
const irPath = args.find((a, i) => !a.startsWith('--') && (i === 0 || !args[i - 1].startsWith('--')));
if (!irPath) {
  console.error('用法: node scripts/frames.js <ir.json> [--at 0,500,1000] [--count 5] [--json]');
  process.exit(2);
}

let ir;
try {
  ir = JSON.parse(fs.readFileSync(irPath, 'utf8'));
} catch (e) {
  console.error('读 IR 失败: ' + e.message);
  process.exit(2);
}
if (!ir || typeof ir.dur !== 'number' || !(ir.dur >= 0)) {
  console.error('IR 缺少数值 dur 字段');
  process.exit(2);
}

let times;
const atRaw = opt('--at', null);
if (atRaw !== null && atRaw !== undefined) {
  times = String(atRaw).split(',').map((s) => Number(s.trim())).filter((n) => isFinite(n));
} else {
  const count = Math.max(1, Math.floor(Number(opt('--count', 5))) || 5);
  times = [];
  for (let i = 0; i < count; i++) times.push(count === 1 ? 0 : Math.round((ir.dur * i) / (count - 1)));
}
if (times.length === 0) {
  console.error('--at 需要至少一个数值时刻（ms）');
  process.exit(2);
}

const frames = times.map((t) => core.renderFrame(ir, t));

if (args.includes('--json')) {
  process.stdout.write(JSON.stringify({ v: 1, ir: irPath, t: times, frames: frames }) + '\n');
  process.exit(0);
}

const W = (s) => { let w = 0; for (const ch of String(s)) w += /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60]/.test(ch) ? 2 : 1; return w; };
const pad = (s, w) => String(s) + ' '.repeat(Math.max(0, w - W(s)));

process.stdout.write('frames · ' + irPath + ' · ' + ir.units.length + ' units / ' + ir.keys.length + ' keys / dur ' + ir.dur + ' ms\n');
for (let i = 0; i < frames.length; i++) {
  const f = frames[i];
  const vis = f.units.filter((u) => u.visible && u.opacity > 0);
  const focus = vis.filter((u) => u.focus);
  process.stdout.write('\nt=' + pad(f.t, 6) + ' · ' + vis.length + '/' + f.units.length + ' visible · focus ' + focus.length + '\n');
  for (const u of vis) {
    const desc = u.kind === 'text' ? JSON.stringify(String(u.text || '').slice(0, 40))
      : u.kind === 'rect' ? ('rect ' + (u.w == null ? '8*s' : u.w) + 'x' + (u.h == null ? '8*s' : u.h))
      : ('link ' + Math.round(u.x1) + ',' + Math.round(u.y1) + ' -> ' + Math.round(u.x2) + ',' + Math.round(u.y2) + (u.arrow ? ' arrow' : ''));
    process.stdout.write('  ' + pad(u.id, 22) + ' ' + pad(u.kind, 5) + ' x=' + pad(Math.round(u.x * 100) / 100, 6)
      + ' y=' + pad(Math.round(u.y * 100) / 100, 6) + ' a=' + pad(u.opacity, 6)
      + (u.focus ? ' focus' : '      ') + '  ' + desc + '\n');
  }
}