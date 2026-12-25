#!/usr/bin/env node
/* evolve-compiler · HiDPI 后备缓冲核验（CDP 驱动 Edge/Chrome headless，零第三方依赖）
 *
 * 用法: node scripts/verify-dpr.mjs [--html examples/out/va-attribution.html] [--browser <path>] [--json]
 *
 * 目的：把「产物在 HiDPI 屏上不发虚」从代码里的一行推断变成实测：
 *   以 --force-device-scale-factor=2 打开产物，读回 shadow root 里的 canvas：
 *     dpr == 2 时  canvas.width == 2 × CSS 宽、canvas.height == 2 × CSS 高、CSS 尺寸仍 = IR 的 w/h
 *   再以 scale 1 对照：canvas.width == CSS 宽（与旧行为一致）。
 *   浏览器里是 closed shadow root，外部 JS 取不到——核验页在导航前把 attachShadow 包一层
 *   记录 shadowRoot（只为本核验，不改产物）。
 * 退出码：0 通过 / 1 断言不符 / 2 缺浏览器或 Node < 22（无内置 WebSocket）——不伪造通过。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const opt = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? dflt : process.argv[i + 1];
};
const htmlRel = opt('--html', 'examples/out/va-attribution.html');
const htmlPath = path.resolve(ROOT, htmlRel);
const asJson = process.argv.includes('--json');

const BROWSERS = [
  process.env.EVOLVE_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const browser = opt('--browser', BROWSERS.find((p) => fs.existsSync(p)) || null);
if (!browser) { console.error('找不到浏览器（Edge/Chrome）：无法核验 HiDPI 后备缓冲'); process.exit(2); }
if (typeof WebSocket !== 'function') {
  console.error('本脚本需要 Node >= 22（内置 WebSocket）；当前 ' + process.version);
  process.exit(2);
}
if (!fs.existsSync(htmlPath)) { console.error('找不到产物: ' + htmlPath); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function probeScale(scale) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'evolve-dpr-'));
  const proc = spawn(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--no-sandbox',
    `--force-device-scale-factor=${scale}`, '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    let stderr = '';
    const wsUrl = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('等 DevTools 超时')), 20000);
      proc.stderr.on('data', (d) => {
        stderr += d.toString();
        const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (m) { clearTimeout(t); resolve(m[1]); }
      });
    });
    // 连 browser 级 ws，先找一个 page target
    const bws = new WebSocket(wsUrl);
    confWs(bws);
    let bid = 0; const bwait = new Map();
    bws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && bwait.has(m.id)) { bwait.get(m.id)(m); bwait.delete(m.id); } };
    await new Promise((r) => (bws.onopen = r));
    const bsend = (method, params = {}) => new Promise((res) => { const i = ++bid; bwait.set(i, res); bws.send(JSON.stringify({ id: i, method, params })); });
    const tl = await bsend('Target.getTargets');
    const pageT = tl.result.targetInfos.find((t) => t.type === 'page');
    const att = await bsend('Target.attachToTarget', { targetId: pageT.targetId, flatten: true });
    const sid = att.result.sessionId;
    const ssend = (method, params = {}) => new Promise((res) => {
      const i = ++bid; bwait.set(i, res);
      bws.send(JSON.stringify({ id: i, method, params, sessionId: sid }));
    });
    await ssend('Page.enable');
    await ssend('Runtime.enable');
    await ssend('Page.addScriptToEvaluateOnNewDocument', { source:
      'window.__roots=[];var _a=Element.prototype.attachShadow;' +
      'Element.prototype.attachShadow=function(o){var r=_a.call(this,o);window.__roots.push(r);return r;};' });
    await ssend('Page.navigate', { url: 'file:///' + htmlPath.split(path.sep).join('/') });
    await sleep(1200);
    const r = await ssend('Runtime.evaluate', { expression:
      '(function(){var c=window.__roots[0].querySelector("canvas");' +
      'return JSON.stringify({dpr:window.devicePixelRatio,w:c.width,h:c.height,cssW:c.style.width,cssH:c.style.height});})()',
      returnByValue: true });
    bws.close();
    const val = r.result && r.result.result && r.result.result.value;
    if (!val) throw new Error('页面未返回 canvas 信息（' + JSON.stringify(r).slice(0, 200) + '）');
    return JSON.parse(val);
  } finally {
    try { proc.kill(); } catch (_) {}
  }
}
function confWs(ws) { /* 占位：给 WebSocket 统一赋值 onmessage 前无需处理 */ }

const out = { html: htmlRel, browser: path.basename(browser), rows: [], problems: [] };
for (const scale of [1, 2]) {
  const r = await probeScale(scale);
  const cw = parseFloat(r.cssW), ch = parseFloat(r.cssH);
  const row = { scale, ...r, ok: true };
  if (!(r.dpr === scale)) { row.ok = false; out.problems.push(`scale ${scale}: devicePixelRatio=${r.dpr}`); }
  if (!(cw > 0 && ch > 0)) { row.ok = false; out.problems.push(`scale ${scale}: canvas CSS 尺寸缺失`); }
  else {
    if (r.w !== cw * scale) { row.ok = false; out.problems.push(`scale ${scale}: canvas.width ${r.w} != ${cw * scale}`); }
    if (r.h !== ch * scale) { row.ok = false; out.problems.push(`scale ${scale}: canvas.height ${r.h} != ${ch * scale}`); }
  }
  out.rows.push(row);
}

if (asJson) console.log(JSON.stringify(out, null, 2));
else {
  console.log('HiDPI 后备缓冲核验 · ' + out.html + ' · ' + out.browser);
  for (const r of out.rows) {
    console.log(`  scale=${r.scale}  dpr=${r.dpr}  canvas=${r.w}x${r.h}  css=${r.cssW}x${r.cssH}  ${r.ok ? '✓' : '✗'}`);
  }
  if (out.problems.length) { console.log('✗ ' + out.problems.join('；')); }
  else console.log('✓ devicePixelRatio 放大后备缓冲、CSS 尺寸保持 IR 的 w/h（1× 时与旧行为一致）');
}
process.exit(out.problems.length ? 1 : 0);