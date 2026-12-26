#!/usr/bin/env node
/* 示例 Adapter：把 evolve-compiler 自身的真实里程碑数据编译成 IR（project-history.json）
 *
 * 数据来源（全部真实可溯源）：
 *   - tag 时间：git log -1 --format=%ci <tag>
 *   - 测试数：各版本 STATUS.md / 发布记录里的测试计数
 * 展示 schema v1.5 的浅色画布 bg、圆角 r、对齐 align，以及 v1.4 颜色插值与 v1.3 任意宽高。
 * 用法：node examples/adapters/make-project-history.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..');
const kit = require(path.join(ROOT, 'src', 'adapter', 'kit.js'));

const MILESTONES = [
  { tag: 'v0.1.0-m0', day: '12-24 18:53', tests: 9,   note: '帧内核 + HTML/SVG', color: '#1f6feb' },
  { tag: 'v0.2.0-m1', day: '12-24 19:02', tests: 17,  note: '层级与连线',       color: '#1f6feb' },
  { tag: 'v0.3.0-m2', day: '12-24 19:10', tests: 29,  note: '压缩编码 + SDK',   color: '#2f81f7' },
  { tag: 'v0.4.0-m3', day: '12-24 19:16', tests: 34,  note: 'SMIL 动画 SVG',    color: '#2f81f7' },
  { tag: 'v0.5.0-m4', day: '12-24 19:36', tests: 47,  note: '视频桥接',         color: '#6e40c9' },
  { tag: 'v0.6.0',    day: '12-25 00:28', tests: 54,  note: '任意宽高 v1.3',    color: '#bf8700' },
  { tag: 'v0.7.0',    day: '12-25 02:49', tests: 64,  note: 'P0 硬化 + 三领域', color: '#bf8700' },
  { tag: 'v1.0.0',    day: '12-25 13:02', tests: 64,  note: '1.0 定版',         color: '#2da44e' },
  { tag: 'v1.4.0',    day: '12-25 14:30', tests: 71,  note: '颜色插值 v1.4',    color: '#2da44e' },
  { tag: 'v1.4.5',    day: '12-26 14:49', tests: 113, note: '设计系统与美学',   color: '#1a7f37' },
];

const W = 760, H = 470, FPS = 30;
const plan = kit.stepPlan({
  steps: MILESTONES.map((m, i) => ({ index: i, name: m.tag })),
  hold: 360, transition: 260, start: 200,
});

const units = [], keys = [];
const push = (id, kind) => units.push({ id, kind });
const at = (id, t, kv) => keys.push(Object.assign({ id, t }, kv));

const styles = [
  { id: 'title', fill: '#1f2328', fontFamily: 'monospace', fontSize: 18 },
  { id: 'sub',   fill: '#656d76', fontFamily: 'monospace', fontSize: 11 },
  { id: 'dim',   fill: '#656d76', fontFamily: 'monospace', fontSize: 12 },
  { id: 'ink',   fill: '#1f2328', fontFamily: 'monospace', fontSize: 12 },
  { id: 'tag',   fill: '#0969da', fontFamily: 'monospace', fontSize: 12 },
];

// 白色圆角主卡片 + 细描边
push('card', 'rect');
// 显式 z=-1：默认 z=0 时按 id 字典序 'bar...' 会排在 'card' 前而被白色卡片盖住
at('card', 0, { x: 16, y: 14, w: W - 32, h: H - 28, r: 16, z: -1, fill: '#ffffff', stroke: '#d0d7de', strokeWidth: 1 });

push('title', 'text');
at('title', 0, { x: W / 2, y: 28, align: 'center', text: 'evolve-compiler · 31 小时真实演进', st: 'title' });

push('sub', 'text');
at('sub', 0, { x: W / 2, y: 54, align: 'center', text: 'git tag 真实时间 × 测试数 · 数据可溯源', st: 'sub' });

push('axis', 'rect');
at('axis', 0, { x: 34, y: 80, w: W - 68, h: 1, fill: '#d0d7de' });

push('foot', 'text');
at('foot', 0, { x: W / 2, y: H - 36, align: 'center', a: 0, text: '9 → 113 tests · 零第三方运行时依赖 · 圆角/对齐/背景 = v1.5', st: 'dim' });
at('foot', plan.steps[9].settle, { a: 1, st: 'sub', e: 'soft' });

MILESTONES.forEach((m, i) => {
  const y = 96 + i * 30;
  const rowW = Math.round(14 + (m.tests / 113) * 150);
  const enter = plan.steps[i].enter;
  const settle = Math.max(plan.steps[i].settle, enter + 160);

  push('tag' + i, 'text');
  at('tag' + i, 0, { x: 36, y: y + 3, text: m.tag, a: 0, st: 'dim' });
  at('tag' + i, enter, { a: 1, st: 'tag', e: 'lin' });

  push('note' + i, 'text');
  at('note' + i, 0, { x: 150, y: y + 3, text: m.day + '  ' + m.note, a: 0, st: 'dim' });
  at('note' + i, enter, { a: 1, st: 'dim' });

  // 圆角进度条：宽度按真实测试数；颜色在 enter→settle 由上一里程碑色插值到本里程碑色
  // 不做 focus 来回切换（省关键帧体积），始终清晰可读
  push('bar' + i, 'rect');
  const prevColor = i === 0 ? m.color : MILESTONES[i - 1].color;
  at('bar' + i, 0, { x: 430, y: y + 4, w: 2, h: 10, r: 5, a: 0, fill: prevColor });
  at('bar' + i, enter, { a: 1, w: 2, fill: prevColor, e: 'soft' });
  at('bar' + i, settle, { w: rowW, fill: m.color });

  // 右对齐测试数：展示 v1.5 align=right
  push('num' + i, 'text');
  at('num' + i, 0, { x: W - 36, y: y + 3, align: 'right', text: m.tests + ' tests', a: 0, st: 'dim' });
  at('num' + i, enter, { a: 1, st: 'ink', e: 'lin' });
});

const ir = {
  v: 1, w: W, h: H, fps: FPS, dur: plan.dur, bg: '#f6f8fa',
  ease: [
    { id: 'lin', type: 'linear' },
    { id: 'soft', type: 'cubic-bezier', args: [0.22, 0.61, 0.36, 1] },
  ],
  styles, units, keys,
};

const out = path.join(ROOT, 'examples', 'project-history.json');
fs.writeFileSync(out, JSON.stringify(ir, null, 2) + '\n', 'utf8');
console.log('IR:', path.relative(ROOT, out), units.length, 'units /', keys.length, 'keys / dur', plan.dur, 'ms');
