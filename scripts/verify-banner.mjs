#!/usr/bin/env node
/* evolve-compiler · banner SMIL 推进实测（真实浏览器 CDP，零第三方依赖）
 *
 * 目的：验证 docs/assets/readme-banner.svg 在真实浏览器里确实随时间推进并循环，
 *       而不只是「结构上有 <animate>」。本机已安装 Edge/Chrome 时运行：
 *         node scripts/verify-banner.mjs [--browser <path>] [--sample-ms 700]
 *
 * 做法：用 --remote-debugging-port=0 启动 headless 浏览器（独立 user-data-dir），
 *       通过 CDP Page.captureScreenshot 在**真实时间轴**上连续截图 4 次
 *       （不使用 --virtual-time-budget，避开 headless 虚拟时钟不推进 SMIL 的问题），
 *       断言相邻截图两两不同。输出落盘到 .tmp-browser/ 供人工复核。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function opt(name, dflt) {
  const i = process.argv.indexOf(name);
  return i < 0 ? dflt : process.argv[i + 1];
}
const BROWSER_CANDIDATES = [
  process.env.EVOLVE_BROWSER,
  opt('--browser', null),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].filter(Boolean);
const browser = BROWSER_CANDIDATES.find(p => fs.existsSync(p));
if (!browser) { console.error('未找到 Edge/Chrome，可用 --browser 指定'); process.exit(2); }

const sampleMs = Number(opt('--sample-ms', '700'));
const outDir = path.join(ROOT, '.tmp-browser');
fs.mkdirSync(outDir, { recursive: true });
const banner = path.join(ROOT, 'docs', 'assets', 'readme-banner.svg');
if (!fs.existsSync(banner)) { console.error('缺少 docs/assets/readme-banner.svg，先运行 node scripts/build-banner.mjs'); process.exit(2); }

const proc = spawn(browser, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
  '--disable-extensions', '--disable-background-networking', '--mute-audio', '--no-sandbox',
  `--user-data-dir=${path.join(outDir, 'cdp-profile')}`, '--remote-debugging-port=0',
  '--window-size=680,420', 'file:///' + encodeURI(banner.replace(/\\/g, '/')),
], { stdio: ['ignore', 'pipe', 'pipe'] });

try {
  let stderr = '';
  const wsUrl = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('等待 DevTools 超时：' + stderr.slice(0, 200))), 20000);
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) { clearTimeout(t); resolve(m[1]); }
    });
  });
  const port = new URL(wsUrl).port;
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r, { once: true }));

  let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  });
  const send = (method, params = {}) => new Promise(r => {
    const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params }));
  });

  await send('Page.enable');
  await new Promise(r => setTimeout(r, sampleMs));
  const shots = [];
  for (let i = 0; i < 4; i++) {
    if (i > 0) await new Promise(r => setTimeout(r, sampleMs));
    const r = await send('Page.captureScreenshot', { format: 'png' });
    const b64 = r.result.data;
    fs.writeFileSync(path.join(outDir, `banner-t${i}.png`), Buffer.from(b64, 'base64'));
    shots.push(b64);
  }
  ws.close();
  const diffs = shots.map((s, i) => i === 0 ? '—' : (s !== shots[i - 1] ? '≠' : '=')).slice(1).join(' ');
  const ok = shots.every((s, i) => i === 0 || s !== shots[i - 1]);
  console.log(`banner SMIL 推进实测：相邻截图对比 [${diffs}] → ${ok ? 'PASS（随时间推进）' : 'FAIL（画面未变化）'}`);
  console.log(`  截图已存 ${path.relative(ROOT, outDir)}/banner-t0..t3.png`);
  process.exitCode = ok ? 0 : 1;
} finally {
  try { proc.kill(); } catch (_) { /* ignore */ }
}
