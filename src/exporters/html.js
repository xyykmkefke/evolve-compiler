/* evolve-compiler · 单文件 HTML 导出器（Node）
 * 把唯一真相源 render.js + paint.js + 极简播放器 + IR 数据内联成一个
 * 零外部请求、Shadow DOM closed 隔离的可嵌入产物。
 * IR 与播放器同处实例级 IIFE，不落到全局；样式全部内联在 closed shadow root 内
 * 并以 [data-evolve] + .evolve-* 限定作用域（ADR-0003 / K5）。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
// 按 IR 规模条件启用 bundle：小 IR 内联原始 IR 避免固定解码器开销，大 IR 走编码压缩
const BUNDLE_THRESHOLD = 100;
const BUNDLE_MARKER = 'data-evolve-bundle="1"';

// 内联前剥离注释与缩进：为每个产物节省约 1 KB gzip，腾出 v1.5 表达力预算；
// 仅删整行注释与 /* */ 块注释，逐行保留换行，语义与源码完全等价。
function compactSource(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/).map((l) => l.trim())
    .filter((l) => l && !l.startsWith('//')).join('\n');
}

function readCore(useBundle) {
  return {
    render: compactSource(fs.readFileSync(path.join(ROOT, 'src', 'core', 'render.js'), 'utf8')),
    paint: compactSource(fs.readFileSync(path.join(ROOT, 'src', 'exporters', 'paint.js'), 'utf8')),
    bundle: useBundle ? compactSource(fs.readFileSync(path.join(ROOT, 'src', 'exporters', 'bundle.js'), 'utf8')) : ''
  };
}

function lightBackground(hex) {
  if (typeof hex !== 'string') return false;
  const m = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(hex);
  if (!m) return false;
  const h = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) > 150;
}

function buildHTML(ir) {
  const keys = Array.isArray(ir.keys) ? ir.keys.length : 0;
  const useBundle = keys >= BUNDLE_THRESHOLD;
  const core = readCore(useBundle);
  const BG = /^#([\da-f]{3}|[\da-f]{6})$/i.test(ir.bg || '') ? ir.bg : '#0d1117';
  const FG = lightBackground(BG) ? '#24292f' : '#c9d1d9';
  const payload = useBundle ? require('./bundle.js').encodeIR(ir) : ir;
  const data = JSON.stringify(payload).replace(/<\//g, '<\\/');
  // 实例级 IIFE：bundle（或原始 IR）与解码后的 IR 私有持有，每个产物实例互不串扰；零外部依赖
  const irInit = useBundle
    ? `var b = ${data};\n  var ir = EvolveBundle.decodeIR(b);`
    : `var ir = ${data};`;
  // 注意：以下两行注释若写进模板就会被内联进每个产物（gzip 多约 200 B），故留在源级——
  //   ① 宿主 script 在 <head> 里（或 body 还没解析出来）时挂到 body，否则 canvas 落进 head 页面空白；
  //   ② HiDPI：dpr 放大后备缓冲（封顶 2x），CSS 尺寸仍按 IR 的 w/h，避免被放大发虚。
  const runtime = `
(function(){
  ${irInit}
  var here = document.currentScript;
  var host = document.createElement('div');
  host.setAttribute('data-evolve', '1');
  var parent = here && here.parentNode;
  if (parent && parent.tagName !== 'HEAD') parent.insertBefore(host, here);
  else (document.body || document.documentElement).appendChild(host);
  var sr = host.attachShadow({mode:'closed'});
  var style = document.createElement('style');
  style.textContent = ':host{all:initial;display:block}' +
    '[data-evolve]{font:12px/1.4 monospace;color:${FG};letter-spacing:normal;word-spacing:normal;' +
    'text-transform:none;font-variant:normal;text-align:left}' +
    '[data-evolve] .evolve-canvas{display:block;background:${BG};border:1px solid #30363d}' +
    '[data-evolve] .evolve-bar{display:flex;gap:8px;align-items:center;margin-top:6px;color:${FG}}' +
    '[data-evolve] .evolve-btn{font:inherit;cursor:pointer;background:#21262d;color:#c9d1d9;border:1px solid #30363d;border-radius:4px;padding:2px 8px}' +
    '[data-evolve] .evolve-range{flex:1}';
  sr.appendChild(style);
  var box = document.createElement('div'); box.setAttribute('data-evolve','1');
  var canvas = document.createElement('canvas'); canvas.className='evolve-canvas';
  var dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  canvas.width = ir.w * dpr; canvas.height = ir.h * dpr;
  canvas.style.width = ir.w + 'px'; canvas.style.height = ir.h + 'px';
  var bar = document.createElement('div'); bar.className='evolve-bar';
  var play = document.createElement('button'); play.className='evolve-btn'; play.textContent='Play';
  var step = document.createElement('button'); step.className='evolve-btn'; step.textContent='Step';
  var range = document.createElement('input'); range.className='evolve-range'; range.type='range';
  range.min='0'; range.max=String(ir.dur); range.step=String(1000/ir.fps); range.value='0';
  var label = document.createElement('span'); label.textContent='0ms';
  bar.appendChild(play); bar.appendChild(step); bar.appendChild(range); bar.appendChild(label);
  box.appendChild(canvas); box.appendChild(bar); sr.appendChild(box);
  var ctx = canvas.getContext('2d'); if (dpr !== 1) ctx.scale(dpr, dpr);
  var t = 0, playing = false, last = 0;
  function draw(){ EvolvePaint.paintCanvas(ctx, EvolveCore.renderFrame(ir, t)); range.value=String(t); label.textContent=Math.round(t)+'ms'; }
  function loop(now){ if(!playing) return; if(last) t += (now-last); last=now; if(t>ir.dur){t=0;} draw(); requestAnimationFrame(loop); }
  play.onclick=function(){ playing=!playing; play.textContent=playing?'Pause':'Play'; last=0; if(playing) requestAnimationFrame(loop); };
  step.onclick=function(){ playing=false; play.textContent='Play'; t=Math.min(ir.dur, t+1000/ir.fps); draw(); };
  range.oninput=function(){ playing=false; play.textContent='Play'; t=Number(range.value); draw(); };
  draw();
})();
`;
  return [
    '<!doctype html><meta charset="utf-8"' + (useBundle ? ' ' + BUNDLE_MARKER : '') + '>',
    '<body>',
    '<script>', core.render, '</script>',
    '<script>', core.paint, '</script>',
    useBundle ? '<script>' + core.bundle + '</script>' : '',
    '<script>', runtime, '</script>'
  ].filter(Boolean).join('\n');
}

module.exports = { buildHTML: buildHTML };
