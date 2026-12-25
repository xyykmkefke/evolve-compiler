#!/usr/bin/env node
/* evolve-compiler · mediabunny WebCodecs muxer 注入链路实测（CDP + Edge/Chrome，仓库零第三方依赖）
 *
 * 用法: node scripts/verify-muxer.mjs --mediabunny <mediabunny.min.mjs 路径> [--sample va-attribution] [--out <仓库外目录>]
 *
 * 说明：mediabunny 是宿主侧 muxer 库，**不入库、不进任何产物**。本脚本只在本机临时启动一个
 *       HTTP 服务，把它作为 /mediabunny.mjs 提供给测试页 import 使用，用于验证 ADR-0006 的
 *       「宿主注入 muxer（addVideoChunk / finalize）→ exportVideoWithWebCodecs」契约。
 *
 * 背景：mediabunny 现行版本（如 1.66.x）API 是 Output + EncodedVideoPacketSource + EncodedPacket，
 *       并非桥接层要求的 addVideoChunk 命名，因此需要宿主写一个薄适配器（本脚本页面内提供），
 *       且 source.add() 是异步的——借此检验桥接层是否正确处理异步 addVideoChunk（不丢包）。
 *
 * 验证判据：
 *   1. 桥接返回 blob 非空、与落盘字节数一致、容器为 MP4（ftyp）
 *   2. 用 mediabunny 的 Input 解码读取器重新解析产物，核对可读取的时长与视频 packet 数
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
if (!mbPath || !fs.existsSync(mbPath)) {
  console.error('用法: node scripts/verify-muxer.mjs --mediabunny <mediabunny.min.mjs> [--sample va-attribution] [--out <dir>]');
  console.error('获取方式：在临时目录运行 npm pack mediabunny，解压后取 package/dist/bundles/mediabunny.min.mjs（不入库）');
  process.exit(2);
}
const sampleName = opt('--sample', 'va-attribution');
const outDir = path.resolve(opt('--out', path.join(os.tmpdir(), 'evolve-muxer-video')));
if (outDir.startsWith(ROOT + path.sep) || outDir === ROOT) {
  console.error('--out 必须是仓库外目录');
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

const BROWSER_CANDIDATES = [
  process.env.EVOLVE_BROWSER, opt('--browser', null),
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].filter(Boolean);
const browser = BROWSER_CANDIDATES.find(p => fs.existsSync(p));
if (!browser) { console.error('未找到 Edge/Chrome'); process.exit(2); }

const ir = JSON.parse(fs.readFileSync(path.join(ROOT, 'examples', sampleName + '.json'), 'utf8'));
const readJs = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const mbJs = fs.readFileSync(mbPath, 'utf8');

const pageHtml = `<!doctype html><html><head><meta charset="utf-8"><title>Muxer verify</title></head>
<body style="margin:0;background:#0d1117"><canvas id="c" width="${ir.w}" height="${ir.h}"></canvas>
<script>${readJs('src/core/render.js')}</script>
<script>${readJs('src/exporters/paint.js')}</script>
<script>${readJs('src/exporters/video.js')}</script>
<script type="module">
import * as mb from '/mediabunny.mjs';
window.__mb = mb;
window.__IR = ${JSON.stringify(ir)};
window.__runMuxer = async function () {
  var ir = window.__IR;
  var codecGuess = mb.VIDEO_CODECS ? mb.VIDEO_CODECS : [];
  var results = { codecListSample: codecGuess.slice ? codecGuess.slice(0, 4) : null, errors: [] };

  async function makeMuxer(w, h, fps, codec) {
    var isAvc = codec.indexOf('avc') === 0;
    var source = new mb.EncodedVideoPacketSource(isAvc ? 'avc' : 'vp9');
    var target = new mb.BufferTarget();
    var output = new mb.Output({
      format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }),
      target: target
    });
    output.addVideoTrack(source, { frameRate: fps });
    await output.start();
    var pending = 0;
    return {
      addVideoChunk: function (chunk, meta) {
        pending++;
        return source.add(mb.EncodedPacket.fromEncodedChunk(chunk), meta).then(function () { pending--; }, function (e) {
          pending--; window.__muxerAddError = String(e && e.message || e);
          throw e;
        });
      },
      finalize: async function () {
        await output.finalize();
        var buf = target.buffer;
        if (!buf) throw new Error('target.buffer 为空');
        return new Blob([buf], { type: 'video/mp4' });
      },
      _pending: function () { return pending; }
    };
  }

  var canvas = document.getElementById('c');
  // 先探测桥接层选择的 codec 是否受浏览器支持
  var probes = await EvolveVideo.probeVideoSupport({});
  var muxerHolder = null;
  var res = await EvolveVideo.exportVideoWithWebCodecs(ir, {
    canvas: canvas, fps: Math.min(ir.fps || 30, 30), codec: 'avc1.42E01E',
    muxerFactory: async function (w, h, fps) {
      muxerHolder = await makeMuxer(w, h, fps, 'avc1.42E01E');
      return muxerHolder;
    }
  });
  if (!res || !res.blob) {
    return { ok: false, probe: probes, fallback: res && res.fallback, reason: res && res.reason, addError: window.__muxerAddError || null };
  }

  var bytes = new Uint8Array(await res.blob.arrayBuffer());
  var bin = '';
  for (var i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }

  // 用 mediabunny 的 Input 解码读取器核对时长与视频 packet 数
  var verify = null;
  try {
    var input = new mb.Input({ source: new mb.BufferSource(bytes), formats: mb.ALL_FORMATS });
    var vtrack = await input.getPrimaryVideoTrack();
    var stats = vtrack ? await vtrack.computePacketStats() : null;
    var dur = vtrack ? await input.computeDuration([vtrack]) : null;
    var decoderConfig = null;
    if (vtrack) {
      decoderConfig = await vtrack.getDecoderConfig().then(function (c) {
        return c ? { codec: c.codec, width: c.codedWidth, height: c.codedHeight } : null;
      }).catch(function () { return null; });
    }
    verify = { hasVideoTrack: !!vtrack, packetCount: stats ? stats.packetCount : null, durationSec: dur, decoderConfig: decoderConfig };
  } catch (e) {
    verify = { error: String(e && e.message || e) };
  }

  return {
    ok: true, mimeType: res.mimeType, bytes: res.bytes, frames: res.frames,
    pendingAtFinalize: muxerHolder ? muxerHolder._pending() : null,
    addError: window.__muxerAddError || null,
    verify: verify, base64: btoa(bin)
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
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolve-muxer-profile-'));

const proc = spawn(browser, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run',
  '--disable-extensions', '--mute-audio', '--no-sandbox',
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

  let id = 0; const pending = new Map(); const consoleErrors = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === 'Runtime.exceptionThrown') consoleErrors.push(JSON.stringify(msg.params).slice(0, 300));
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  });
  const send = (method, params = {}) => new Promise(r => {
    const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params }));
  });

  await send('Runtime.enable');
  let ready = false;
  for (let i = 0; i < 80; i++) {
    const r = await send('Runtime.evaluate', { expression: 'window.__ready === true', returnByValue: true });
    if (r.result?.result?.value === true) { ready = true; break; }
    await new Promise(r => setTimeout(r, 150));
  }
  if (!ready) {
    console.error('页面模块未就绪', consoleErrors.join('\n'));
    cleanup(); process.exit(1);
  }

  const first = await send('Runtime.evaluate', { expression: 'window.__runMuxer()', awaitPromise: true, returnByValue: true });
  const val = first.result?.result?.value;
  if (!val) {
    console.error('未返回结果:', JSON.stringify(first.result).slice(0, 400), consoleErrors.join('\n'));
    cleanup(); process.exit(1);
  }
  if (!val.ok) {
    console.log('桥接降级:', JSON.stringify(val));
    cleanup(); process.exit(1);
  }

  const bin = Buffer.from(val.base64, 'base64');
  const outFile = path.join(outDir, sampleName + '-muxer-mp4.mp4');
  fs.writeFileSync(outFile, bin);
  const ftypOk = bin.length > 8 && bin.toString('ascii', 4, 8) === 'ftyp';
  const sizeOk = bin.length === val.bytes;
  const report = {
    browser: versionInfo.Browser, mediabunnyBundle: path.basename(mbPath),
    mimeType: val.mimeType, bytes: val.bytes, expectedFrames: val.frames,
    sizeMatches: sizeOk, ftypOk, pendingAtFinalize: val.pendingAtFinalize, addError: val.addError,
    mediabunnyReadback: val.verify, output: outFile,
  };
  fs.writeFileSync(path.join(outDir, sampleName + '-muxer-mp4.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('mediabunny muxer 注入实测结果:');
  console.log(JSON.stringify(report, null, 2));
  ws.close();
  cleanup();
  process.exit(ftypOk && sizeOk ? 0 : 1);
} catch (e) {
  console.error('实测异常:', e.message);
  cleanup();
  process.exit(1);
}
