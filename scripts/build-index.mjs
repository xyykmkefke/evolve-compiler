#!/usr/bin/env node
/* evolve-compiler · 示例索引页生成器（Node，零第三方依赖、跨平台）
 *
 * 用法: node scripts/build-index.mjs [--out examples/out/index.html]
 *
 * 扫描 examples/*.json（仅顶层；m1-invalid/ 等子目录是「必须被拒绝」的非法样例，
 * 不进入索引），为每份 IR：
 *   - 读 w/h/dur、units.length、keys.length、IR 文件体积；
 *   - 用 src/core/render.js 求 t=0 帧，再由 src/exporters/paint.js 的 paintSVG
 *     在采样时刻里选信息量最大的一帧生成代表帧 SVG（与交互版 / 动画版同一 FrameDesc 来源），base64 内联为缩略图；
 *   - 链接到已构建的 ./<name>.html 与 ./<name>.anim.svg。
 *
 * 产物是一个**纯静态生成物**：零外部请求（无 CDN/字体）、深色、可 file:// 直接打开。
 * 为便于 CI 逐字节比对，输出不含时间戳与绝对路径，样例按名字排序。
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const core = require('../src/core/render.js');
const paint = require('../src/exporters/paint.js');

const EXAMPLES_DIR = path.join(ROOT, 'examples');
const DEFAULT_OUT = path.join(EXAMPLES_DIR, 'out', 'index.html');

// ---------- 参数 ----------
const argv = process.argv.slice(2);
let outFile = DEFAULT_OUT;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--out') {
    const v = argv[++i];
    if (!v) die('--out 需要一个路径');
    outFile = path.resolve(process.cwd(), v);
  } else if (a.startsWith('--out=')) {
    outFile = path.resolve(process.cwd(), a.slice(6));
  } else if (a === '-h' || a === '--help') {
    console.log('用法: node scripts/build-index.mjs [--out <file>]');
    process.exit(0);
  } else {
    die('未知参数: ' + a);
  }
}
function die(msg) {
  console.error('build-index: ' + msg);
  process.exit(2);
}

// ---------- 收集样例 ----------
const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const samples = [];
const skipped = [];
for (const f of fs.readdirSync(EXAMPLES_DIR).sort()) {
  if (!f.endsWith('.json')) continue; // 顶层 only：子目录（m1-invalid/ 等）自然被排除
  const full = path.join(EXAMPLES_DIR, f);
  if (!fs.statSync(full).isFile()) continue;
  const name = path.basename(f, '.json');
  let ir;
  try {
    ir = JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (e) {
    skipped.push({ name, reason: 'JSON 解析失败: ' + e.message });
    continue;
  }
  const units = Array.isArray(ir.units) ? ir.units.length : 0;
  const keys = Array.isArray(ir.keys) ? ir.keys.length : 0;
  let thumb = null;
  let thumbAt = 0;
  try {
    // 缩略图不固定取 t=0：不少样例在 t=0 时元素尚未入场（a=0），缩略图会偏空。
    // 在若干采样时刻里选「信息量最大」的一帧：按可见单元数 + 文本长度加权，取最大者（并列取较早时刻）。
    const dur = ir.dur;
    const picks = [];
    const N = 24;
    for (let k = 0; k <= N; k++) {
      const t = Math.round((dur * k) / N);
      const f = core.renderFrame(ir, t);
      const vis = f.units.filter((u) => u.visible && u.opacity > 0);
      let score = 0;
      for (const u of vis) {
        score += 1;
        if (u.kind === 'text') score += Math.min(4, (u.text || '').length / 8);
        if (u.kind === 'rect') score += 0.5;
      }
      picks.push({ t, score });
    }
    picks.sort((a, b) => (b.score - a.score) || (a.t - b.t));
    thumbAt = picks[0].t;
    const svg = paint.paintSVG(core.renderFrame(ir, thumbAt));
    thumb = Buffer.from(svg, 'utf8').toString('base64');
  } catch (e) {
    skipped.push({ name, reason: '缩略帧渲染失败: ' + e.message });
    continue;
  }
  samples.push({
    name,
    w: ir.w,
    h: ir.h,
    dur: ir.dur,
    fps: ir.fps,
    units,
    keys,
    irBytes: fs.statSync(full).size,
    thumb,
    thumbAt,
    html: fs.existsSync(path.join(EXAMPLES_DIR, 'out', name + '.html')),
    anim: fs.existsSync(path.join(EXAMPLES_DIR, 'out', name + '.anim.svg')),
  });
}

if (samples.length === 0) die('examples/ 下没有可用的 IR 样例');

// ---------- 渲染页面 ----------
const css = `
:root{--bg:#0b0f14;--panel:#11161d;--line:#21262d;--fg:#c9d1d9;--dim:#8b949e;--accent:#58a6ff;--ok:#3fb950;--warn:#d29922}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--fg);
  font:14px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,"Liberation Mono",monospace}
header{padding:28px 24px 18px;border-bottom:1px solid var(--line);background:var(--panel)}
h1{margin:0 0 6px;font-size:20px;letter-spacing:.2px}
.sub{color:var(--dim);font-size:13px}
.note{margin-top:10px;padding:8px 10px;border:1px dashed var(--line);border-radius:6px;
  color:var(--dim);font-size:12px}
.note code{color:var(--accent)}
main{max-width:1180px;margin:0 auto;padding:22px 24px 48px}
.count{color:var(--dim);font-size:12px;margin:0 0 14px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;overflow:hidden;
  display:flex;flex-direction:column}
.thumb{background:#0d1117;border-bottom:1px solid var(--line);height:196px;
  display:block;padding:10px}
.thumb img{width:100%;height:100%;object-fit:contain;display:block;background:#0d1117}
.body{padding:12px 14px 14px;display:flex;flex-direction:column;gap:8px;flex:1}
.name{margin:0;font-size:14px;color:#e6edf3;word-break:break-all}
.meta{display:grid;grid-template-columns:auto 1fr;gap:2px 10px;margin:0;font-size:12px}
.meta dt{color:var(--dim)}
.meta dd{margin:0;color:var(--fg)}
.links{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto;padding-top:6px}
.links a,.links span{font-size:12px;padding:3px 9px;border-radius:5px;border:1px solid var(--line);
  text-decoration:none;background:#21262d;color:var(--fg)}
.links a:hover{border-color:var(--accent);color:var(--accent)}
.links span.missing{opacity:.45;cursor:not-allowed}
footer{max-width:1180px;margin:0 auto;padding:0 24px 40px;color:var(--dim);font-size:12px}
footer a{color:var(--accent)}
`;

const fmtKB = (n) => (n / 1024).toFixed(1) + ' KB';

const cards = samples
  .map((s) => {
    const links = [];
    links.push(
      s.html
        ? `<a href="./${esc(s.name)}.html">▶ 交互版</a>`
        : `<span class="missing" title="${esc(s.name)}.html 尚未构建">交互版（未构建）</span>`
    );
    links.push(
      s.anim
        ? `<a href="./${esc(s.name)}.anim.svg">◔ 动画版</a>`
        : `<span class="missing" title="${esc(s.name)}.anim.svg 尚未构建">动画版（未构建）</span>`
    );
    return `    <article class="card">
      <div class="thumb"><img alt="${esc(s.name)} 代表帧缩略图（t=${s.thumbAt}ms）" src="data:image/svg+xml;base64,${s.thumb}"></div>
      <div class="body">
        <h2 class="name">${esc(s.name)}</h2>
        <dl class="meta">
          <dt>画布</dt><dd>${esc(s.w)} × ${esc(s.h)}</dd>
          <dt>units / keys</dt><dd>${s.units} / ${s.keys}</dd>
          <dt>时长</dt><dd>${esc(s.dur)} ms · ${esc(s.fps)} fps</dd>
          <dt>缩略帧</dt><dd>t=${esc(s.thumbAt)} ms</dd>
          <dt>IR 体积</dt><dd>${fmtKB(s.irBytes)}</dd>
        </dl>
        <div class="links">${links.join('\n          ')}</div>
      </div>
    </article>`;
  })
  .join('\n');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>evolve-compiler · 样例索引</title>
<style>${css}</style>
</head>
<body>
<header>
  <h1>evolve-compiler · 样例索引</h1>
  <div class="sub">每张卡片的缩略图是该样例<strong>信息量最大的一帧</strong>（由 <code>renderFrame</code> → <code>paintSVG</code> 现场求出），内联 SVG 无外部请求。</div>
  <div class="note">本页由 <code>node scripts/build-index.mjs</code> 从 <code>examples/</code> 自动生成，请勿手改。改样例或重建产物后重新运行脚本即可。</div>
</header>
<main>
  <p class="count">共 ${samples.length} 份样例（examples/ 顶层 *.json；子目录 m1-invalid/ · edge/ · edge-invalid/ 不进入索引）· 交互版为单文件 HTML，动画版为 SMIL 动画 SVG</p>
  <div class="grid">
${cards}
  </div>
</main>
<footer>
  <p>体积/求帧分析：<code>node scripts/analyze.mjs</code>（文档见 docs/analyze.md）。规模上限见 docs/scale-and-performance.md。</p>
</footer>
</body>
</html>
`;

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, html, 'utf8');

const rel = path.relative(ROOT, outFile).split(path.sep).join('/');
console.log('built ' + rel + '  ' + Buffer.byteLength(html, 'utf8') + ' bytes  ' + samples.length + ' samples');
for (const s of samples) {
  console.log(
    '  ' + s.name.padEnd(16) + s.w + 'x' + s.h + '  ' + s.units + 'u/' + s.keys + 'k  ' +
    s.dur + 'ms  ' + fmtKB(s.irBytes) + (s.html ? '' : '  [未构建 html]') + (s.anim ? '' : '  [未构建 anim]')
  );
}
for (const s of skipped) console.log('  skipped ' + s.name + ': ' + s.reason);
