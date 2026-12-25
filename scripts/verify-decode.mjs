#!/usr/bin/env node
/* evolve-compiler · 视频产物解码回读核验（CDP + mediabunny，仓库零第三方依赖）
 *
 * 用法: node scripts/verify-decode.mjs --mediabunny <bundle.mjs> --file <video.webm|video.mp4> [--browser <path>]
 *
 * 目的：把「产物可播放」从「容器魔数/box 结构正确」升级为「真实解码器读得出视频轨、
 *       packet 数与时长」。mediabunny 为宿主侧临时库，不入库、不进产物。
 * 说明：核验在浏览器（Edge/Chrome）里用 mediabunny 的 Input/BufferSource 解析，
 *       读取 primary video track 的 packet 统计、时长与 decoderConfig；
 *       验证的是「浏览器解码器可解析」，不等于所有外部播放器兼容。
 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function opt(name, dflt) {
  const i = process.argv.indexOf(name);
  return i < 0 ? dflt : process.argv[i + 1];
}
const mbPath = opt('--mediabunny', null);
const filePath = opt('--file', null);
if (!mbPath || !fs.existsSync(mbPath) || !filePath || !fs.existsSync(filePath)) {
  console.error('用法: node scripts/verify-decode.mjs --mediabunny <bundle.mjs> --file <video.webm|video.mp4>');
  process.exit(2);
}
const mbJs = fs.readFileSync(mbPath, 'utf8');
const videoB64 = fs.readFileSync(filePath).toString('base64');
const fileBytes = fs.statSync(filePath).size;

const BROWSER_CANDIDATES = [
  process.env.EVOLVE_BROWSER, opt('--browser', null),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].filter(Boolean);
const browser = BROWSER_CANDIDATES.find(p => fs.existsSync(p));
if (!browser) { console.error('未找到 Edge/Chrome'); process.exit(2); }

const pageHtml = `<!doctype html><html><head><meta charset="utf-8"><title>decode verify</title></head>
<body>
<script type="module">
import * as mb from '/mediabunny.mjs';
window.__decode = async function (b64) {
  var bin = atob(b64);
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  var input = new mb.Input({ source: new mb.BufferSource(bytes), formats: mb.ALL_FORMATS });
  var fmt = input.format;
  var vtrack = await input.getPrimaryVideoTrack();
  var stats = vtrack ? await vtrack.computePacketStats() : null;
  var dur = null;
  if (vtrack) { try { dur = await input.computeDuration([vtrack]); } catch (e) { dur = 'err:' + e.message; } }
  var decoderConfig = null;
  if (vtrack) {
    try {
      var c = await vtrack.getDecoderConfig();
      decoderConfig = c ? { codec: c.codec, width: c.codedWidth, height: c.codedHeight } : null;
    } catch (e) { decoderConfig = 'err:' + e.message; }
  }
  return {
    formatName: fmt ? (fmt.name || fmt.constructor.name) : null,
    hasVideoTrack: !!vtrack,
    packetCount: stats ? stats.packetCount : null,
    durationSec: dur,
    decoderConfig: decoderConfig
  };
};
window.__ready = true;
</script></body></html>`;

const server = http.createServer((req, res) => {
  if (req.url === '/mediabunny.mjs') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
    res.end(mbJs);
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(pageHtml);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolve-decode-profile-'));
const proc = spawn(browser, [
  '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
  '--disable-extensions', '--mute-audio',
  `--user-data-dir=${profileDir}`, '--remote-debugging-port=0',
  `http://127.0.0.1:${port}/`,
], { stdio: ['ignore', 'pipe', 'pipe'] });
function cleanup() {
  try { proc.kill(); } catch (_) {}
  try { server.close(); } catch (_) {}
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
}
process.on('exit', cleanup);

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
  const cdpPort = new URL(wsUrl).port;
  const versionInfo = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json();
  const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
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
  await send('Runtime.enable');
  for (let i = 0; i < 80; i++) {
    const r = await send('Runtime.evaluate', { expression: 'window.__ready === true', returnByValue: true });
    if (r.result?.result?.value === true) break;
    await new Promise(r => setTimeout(r, 150));
  }
  const res = await send('Runtime.evaluate', {
    expression: 'window.__decode(' + JSON.stringify(videoB64) + ')',
    awaitPromise: true, returnByValue: true,
  });
  const val = res.result?.result?.value;
  if (!val || val.hasVideoTrack !== true) {
    console.error('解码回读失败:', JSON.stringify(val || res.result).slice(0, 400));
    cleanup(); process.exit(1);
  }
  const report = { file: filePath, bytes: fileBytes, browser: versionInfo.Browser, ...val };
  console.log(JSON.stringify(report, null, 2));
  ws.close();
  cleanup();
  process.exit(val.packetCount > 0 && typeof val.durationSec === 'number' && val.durationSec > 0 ? 0 : 1);
} catch (e) {
  console.error('实测异常:', e.message);
  cleanup();
  process.exit(1);
}
