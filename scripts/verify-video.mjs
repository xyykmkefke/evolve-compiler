#!/usr/bin/env node
/* evolve-compiler · T0.2 真实视频编码实测（Edge/Chrome headless + CDP，零第三方依赖）
 *
 * 用法: node scripts/verify-video.mjs [--sample va-attribution] [--out <仓库外目录>] [--browser <path>]
 *
 * 判据（ROADMAP T0.2）：用 recordVideo 在真实浏览器录一段视频，验证
 * 「探测 → 录制 → blob 落盘」全链路；仓库外产出可播放的 .webm/.mp4，附时长/体积/frames 与浏览器版本。
 *
 * 做法：
 *   1. 本地临时 HTTP 服务托管一个自包含录制页（内联 render.js / paint.js / video.js 与 IR 数据）
 *      —— 避免 file:// 的 CORS 限制；页面加载后调用 EvolveVideo.probeVideoSupport 与 recordVideo
 *   2. CDP Runtime.evaluate(awaitPromise=true) 执行录制，拿到 Blob 的 base64 回传 Node 写盘
 *      —— 不依赖浏览器下载目录策略，headless 下无需交互会话即可落盘
 *   3. Node 侧校验文件容器魔数（WebM EBML 0x1A45DFA3 / MP4 ftyp），非空且与返回 bytes 一致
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
const sampleName = opt('--sample', 'va-attribution');
const prefer = opt('--prefer', 'webm'); // webm | mp4
if (!['webm', 'mp4'].includes(prefer)) {
  console.error('--prefer 只能是 webm 或 mp4');
  process.exit(2);
}
const outDir = path.resolve(opt('--out', path.join(os.tmpdir(), 'evolve-t0.2-video')));
if (outDir.startsWith(ROOT + path.sep) || outDir === ROOT) {
  console.error('--out 必须是仓库外目录（判据要求产物不混入仓库）');
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });
// 独立 profile 目录在运行结束后清理，避免在系统临时目录里堆积
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolve-t02-profile-'));
process.on('exit', () => {
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
});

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

const ir = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', sampleName + '.json'), 'utf8'));
const readJs = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
// video.js 是 UMD/IIFE，直接 <script> 内联后挂到 window.EvolveVideo / EvolveCore / EvolvePaint
const pageHtml = `<!doctype html><html><head><meta charset="utf-8"><title>T0.2 record</title></head>
<body style="margin:0;background:#0d1117"><canvas id="c" width="${ir.w}" height="${ir.h}"></canvas>
<script>${readJs('src/core/render.js')}</script>
<script>${readJs('src/exporters/paint.js')}</script>
<script>${readJs('src/exporters/video.js')}</script>
<script>
window.__IR = ${JSON.stringify(ir)};
window.__runRecord = async function (prefer) {
  var probe = EvolveVideo.probeVideoSupport({});
  var opts = { canvas: document.getElementById('c'), fps: Math.min(window.__IR.fps || 30, 30) };
  if (prefer === 'webm') opts.mimeType = 'video/webm';
  if (prefer === 'mp4') opts.mimeType = 'video/mp4;codecs=avc1.42E01E';
  var res = await EvolveVideo.recordVideo(window.__IR, opts);
  if (!res || !res.blob) {
    return { ok: false, probe: probe, fallback: res && res.fallback, reason: res && res.reason };
  }
  var buf = await res.blob.arrayBuffer();
  var bytes = new Uint8Array(buf);
  var bin = '';
  var CH = 0x8000;
  for (var i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return {
    ok: true, probe: probe, mimeType: res.mimeType, bytes: res.bytes,
    frames: res.frames, base64: btoa(bin),
    durationMs: window.__IR.dur
  };
};
</script></body></html>`;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(pageHtml);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const proc = spawn(browser, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
  '--disable-extensions', '--mute-audio', '--no-sandbox',
  '--autoplay-policy=no-user-gesture-required',
  `--user-data-dir=${profileDir}`,
  '--remote-debugging-port=0', `http://127.0.0.1:${port}/`,
], { stdio: ['ignore', 'pipe', 'pipe'] });

function die(msg, code = 1) {
  console.error('T0.2 实测失败:', msg);
  try { proc.kill(); } catch (_) {}
  server.close();
  process.exit(code);
}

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
  // 等页面脚本就绪
  for (let i = 0; i < 50; i++) {
    const r = await send('Runtime.evaluate', { expression: 'typeof window.__runRecord === "function"', returnByValue: true });
    if (r.result && r.result.result && r.result.result.value === true) break;
    await new Promise(r => setTimeout(r, 100));
  }

  const first = await send('Runtime.evaluate', {
    expression: 'window.__runRecord(' + JSON.stringify(prefer) + ')', awaitPromise: true, returnByValue: true,
  });
  const val = first.result && first.result.result ? first.result.result.value : null;
  if (!val) die('页面未返回录制结果（Runtime.evaluate 异常）：' + JSON.stringify(first.result).slice(0, 300));
  if (!val.ok) {
    console.log('录制降级（probe=' + JSON.stringify(val.probe) + ', reason=' + val.reason + '）');
    die('浏览器未产出视频（降级路径被正确触发，但未达成录制判据）');
  }

  const isWebm = (val.mimeType || '').includes('webm');
  const ext = isWebm ? '.webm' : '.mp4';
  const outFile = path.join(outDir, sampleName + '-t02-' + prefer + ext);
  const bin = Buffer.from(val.base64, 'base64');
  fs.writeFileSync(outFile, bin);

  // 容器魔数校验：WebM = EBML 0x1A45DFA3；MP4 = 第 4..8 字节为 'ftyp'
  let magicOk = false;
  if (isWebm) magicOk = bin.length > 4 && bin.readUInt32BE(0) === 0x1a45dfa3;
  else magicOk = bin.length > 8 && bin.toString('ascii', 4, 8) === 'ftyp';
  const sizeOk = bin.length > 0 && bin.length === val.bytes;

  const report = {
    browser: versionInfo.Browser || 'unknown',
    userAgent: versionInfo['User-Agent'] || '',
    protocol: versionInfo['Protocol-Version'] || '',
    sample: sampleName,
    probe: val.probe,
    mimeType: val.mimeType,
    durationMs: val.durationMs,
    frames: val.frames,
    bytes: val.bytes,
    sizeMatches: sizeOk,
    containerMagicOk: magicOk,
    output: outFile,
    recordedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(outDir, sampleName + '-t02-' + prefer + '.json'), JSON.stringify(report, null, 2), 'utf8');

  console.log('T0.2 真实视频编码实测：' + (magicOk && sizeOk ? 'PASS' : 'FAIL'));
  console.log(JSON.stringify({ ...report, base64: undefined }, null, 2));

  ws.close();
  proc.kill();
  server.close();
  process.exitCode = (magicOk && sizeOk) ? 0 : 1;
} catch (e) {
  die(e.message);
}
