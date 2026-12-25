#!/usr/bin/env node
/* evolve-compiler · 浏览器端绘制耗时基准（CDP 驱动 Edge/Chrome headless，零第三方依赖）
 *
 * 用法: node scripts/bench-paint.mjs --html <built.html> --ir <ir.json> [--ir <ir.json>...]
 *            [--frames 60] [--browser <path>] [--json]
 *
 * 口径：在真实浏览器（headless，软件光栅：--disable-gpu）里，对每个 IR 均匀取 frames 帧：
 *   1. paint  = EvolvePaint.paintCanvas(ctx, frame) 的耗时（不含求帧）
 *   2. flush  = paint 后再 getImageData(0,0,1,1) 强制落栅格，因此 pub 包含真实光栅时间（保守上界）
 *   3. total  = renderFrame + paint + flush（播放器每帧 draw() 的完整路径）
 *   --html 只用来提供 EvolveCore / EvolvePaint 两个全局（产物自带的 runtime 已把它们挂到全局）；
 *   IR 由本脚本临时 HTTP 端口喂给页面，不写盘、不入库。
 *
 * 边界：headless + 软件光栅 ≠ 真实 GPU 合成；不含浏览器合成与显示（present）时间；
 *       performance.now() 在 Chromium 里分辨率约 100 µs。只作「数量级与相对比较」用。
 */
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// CDP 走 Node 内置 WebSocket（Node >= 22）；低版本明确退出，不假装通过
if (typeof WebSocket !== 'function') {
  console.error('bench-paint 需要 Node >= 22（内置 WebSocket），当前 ' + process.version);
  process.exit(2);
}

function opt(name, dflt) {
  const i = process.argv.indexOf(name);
  return i < 0 ? dflt : process.argv[i + 1];
}
function opts(name) {
  const out = [];
  for (let i = 0; i < process.argv.length; i++) if (process.argv[i] === name) out.push(process.argv[i + 1]);
  return out;
}

const htmlPath = path.resolve(ROOT, opt('--html', 'examples/out/va-attribution.html'));
const irPaths = opts('--ir').map((p) => path.resolve(p));
const frames = Number(opt('--frames', '60'));
const asJson = process.argv.includes('--json');

const BROWSER_CANDIDATES = [
  opt('--browser', ''),
  process.env.EVOLVE_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].filter(Boolean);
const browser = BROWSER_CANDIDATES.find((p) => fs.existsSync(p));
if (!browser) { console.error('找不到可用的浏览器（可用 --browser 指定）'); process.exit(2); }
if (!irPaths.length) { console.error('用法: node scripts/bench-paint.mjs --html <built.html> --ir <ir.json> [--ir ...] [--frames 60]'); process.exit(2); }

const htmlText = fs.readFileSync(htmlPath, 'utf8');
const irTexts = irPaths.map((p) => fs.readFileSync(p, 'utf8'));
const labels = irPaths.map((p) => path.relative(ROOT, p).split(path.sep).join('/'));

const server = http.createServer((req, res) => {
  if (req.url === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(htmlText); return; }
  const m = /^\/ir(\d+)\.json$/.exec(req.url || '');
  if (m && irTexts[Number(m[1])]) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(irTexts[Number(m[1])]);
    return;
  }
  res.writeHead(404); res.end('not found');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolve-bench-paint-'));
const proc = spawn(browser, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
  '--disable-extensions', '--mute-audio',
  '--user-data-dir=' + profileDir, '--remote-debugging-port=0',
  'http://127.0.0.1:' + port + '/',
], { stdio: ['ignore', 'pipe', 'pipe'] });

function cleanup() {
  try { proc.kill(); } catch (_) {}
  try { server.close(); } catch (_) {}
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
}
process.on('exit', cleanup);

const PAGE_FN = [
'(async () => {',
'  const N = ' + frames + ', COUNT = ' + irTexts.length + ';',
'  const pct = (arr, p) => { const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p / 100 * s.length) - 1))]; };',
'  const out = [];',
'  for (let k = 0; k < COUNT; k++) {',
'    const ir = await (await fetch("/ir" + k + ".json")).json();',
'    const cv = document.createElement("canvas"); cv.width = ir.w; cv.height = ir.h;',
'    const ctx = cv.getContext("2d", { alpha: false });',
'    for (let i = 0; i < Math.min(10, N); i++) { EvolvePaint.paintCanvas(ctx, EvolveCore.renderFrame(ir, ir.dur * i / N)); }',
'    const paint = [], flush = [], total = [];',
'    for (let i = 0; i < N; i++) {',
'      const t = ir.dur * (i + 0.5) / N;',
'      const a = performance.now();',
'      const f = EvolveCore.renderFrame(ir, t);',
'      const b = performance.now();',
'      EvolvePaint.paintCanvas(ctx, f);',
'      const c = performance.now();',
'      ctx.getImageData(0, 0, 1, 1);',
'      const d = performance.now();',
'      paint.push(c - b); flush.push(d - c); total.push(d - a);',
'    }',
'    out.push({ keys: ir.keys.length, units: ir.units.length, w: ir.w, h: ir.h,',
'      paintP50: pct(paint, 50), paintP99: pct(paint, 99),',
'      flushP50: pct(flush, 50), flushP99: pct(flush, 99),',
'      totalP50: pct(total, 50), totalP99: pct(total, 99) });',
'  }',
'  return out;',
'})()',
].join('\n');

try {
  let stderr = '';
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('等待 DevTools 超时：' + stderr.slice(0, 200))), 30000);
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
  });
  const cdpPort = new URL(wsUrl).port;
  const versionInfo = await (await fetch('http://127.0.0.1:' + cdpPort + '/json/version')).json();
  const targets = await (await fetch('http://127.0.0.1:' + cdpPort + '/json/list')).json();
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  });
  const send = (method, params) => new Promise((r) => {
    const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params: params || {} }));
  });
  await send('Runtime.enable');
  // 等页面把两个全局挂好（产物 runtime 是同步执行的，通常一两轮就绪）
  for (let i = 0; i < 60; i++) {
    const r = await send('Runtime.evaluate', { expression: 'typeof EvolveCore === "object" && typeof EvolvePaint === "object" && typeof EvolvePaint.paintCanvas === "function"', returnByValue: true });
    if (r.result && r.result.result && r.result.result.value === true) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  const res = await send('Runtime.evaluate', { expression: PAGE_FN, awaitPromise: true, returnByValue: true });
  const val = res.result && res.result.result && res.result.result.value;
  if (!Array.isArray(val)) {
    console.error('绘制基准失败:', JSON.stringify(res.result || res).slice(0, 500));
    cleanup(); process.exit(1);
  }
  const rows = val.map((r, i) => Object.assign({ label: labels[i] }, r));
  const report = { browser: versionInfo.Browser, frames: frames, html: path.relative(ROOT, htmlPath).split(path.sep).join('/'), rows: rows };
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('浏览器端绘制耗时 · ' + report.browser + ' · headless 软件光栅(--disable-gpu) · ' + frames + ' 帧/例 · ms');
    console.log('用例'.padEnd(34) + 'keys'.padStart(7) + 'units'.padStart(7) + 'paint p50'.padStart(11) + 'paint p99'.padStart(11) + 'flush p50'.padStart(11) + 'total p50'.padStart(11) + 'total p99'.padStart(11));
    for (const r of rows) {
      console.log(r.label.padEnd(34) + String(r.keys).padStart(7) + String(r.units).padStart(7)
        + r.paintP50.toFixed(2).padStart(11) + r.paintP99.toFixed(2).padStart(11)
        + r.flushP50.toFixed(2).padStart(11) + r.totalP50.toFixed(2).padStart(11) + r.totalP99.toFixed(2).padStart(11));
    }
    console.log('paint = paintCanvas 调用；flush = 再 getImageData(1x1) 强制落栅格；total = renderFrame + paint + flush（播放器每帧路径）');
  }
  ws.close();
  cleanup();
  process.exit(0);
} catch (e) {
  console.error('绘制基准异常:', e.message);
  cleanup();
  process.exit(1);
}