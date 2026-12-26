#!/usr/bin/env node
/* evolve-compiler · 示例索引页生成器（Node，零第三方依赖、跨平台）
 *
 * 用法: node scripts/build-index.mjs [--out examples/out/index.html]
 *
 * 扫描 examples/*.json（仅顶层；m1-invalid/、edge/、edge-invalid/、adapters/ 等子目录不进入索引）。
 * 页面结构（面向「点开即懂」，而不是内部里程碑进度）：
 *   1) 首屏：一句话价值 + 30 秒上手命令 + 常用链接；
 *   2) before / after 对照：左边真实文本 diff（结果），右边真实动画产物（过程）；
 *   3) 样例卡：人话标题与一句话说明 + 代表帧封面（内联 SVG）+ 播放动画 / 交互版链接。
 *
 * 输出为纯静态生成物：无 CDN / 外部字体请求，可 file:// 直接打开；不含时间戳与绝对路径，顺序稳定。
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
const OUT_DIR = path.join(EXAMPLES_DIR, 'out');
const DEFAULT_OUT = path.join(OUT_DIR, 'index.html');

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

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// 人话标题与一句话说明（面向陌生人，而非内部里程碑编号）
const INFO = {
  'project-history': ['项目自己的 31 小时', '真实 git tag 时间与测试数：圆角卡片、右对齐数字、进度条颜色渐变。'],
  'table-regression': ['订单表格改了哪 3 处', '一份 5 列 × 6 行的订单表，改动前后对比：改一格、删一行、加一行。'],
  'color-transition': ['状态色渐变', 'v1.4 颜色插值：状态块从蓝到琥珀再到绿连续过渡。'],
  'memory-heap': ['内存堆快照演变', '内存分配与回收过程（v1.3 任意宽高矩形画堆块）。'],
  'protocol-trace': ['协议轨迹回放', 'HTTP 交互时序：请求、响应、重试的先后与焦点迁移。'],
  'va-attribution': ['归因报告过程演示', '真实归因报告（visual-assert）的逐步回放。'],
  'hello-world': ['最小入门样例', '几个单元与关键帧，看懂 IR 契约的最小样本。'],
  'hierarchy': ['层级容器 parent', '父子容器嵌套：位置、缩放、焦点沿父链自动合成。'],
  'links': ['连接线 link', '带箭头连接线，端点按真实几何与锚点跟随。'],
  'handover': ['身份交接 handover', '实体消失与新实体出现之间，用 Adapter 身份交接过渡。'],
  'stress': ['压力样例 stress', '30 单元 / 600 关键帧，用来压体积预算与求帧性能。'],
};
const FEATURED = [
  'project-history', 'table-regression', 'color-transition',
  'memory-heap', 'protocol-trace', 'va-attribution',
  'hello-world', 'hierarchy', 'links', 'handover', 'stress',
];

// ---------- 收集样例 ----------
const found = [];
for (const f of fs.readdirSync(EXAMPLES_DIR).sort()) {
  if (!f.endsWith('.json')) continue; // 只取顶层
  const full = path.join(EXAMPLES_DIR, f);
  if (!fs.statSync(full).isFile()) continue;
  const name = path.basename(f, '.json');
  let ir;
  try {
    ir = JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch (e) {
    die('JSON 解析失败: ' + f + ' ' + e.message);
  }
  found.push({ name, ir, irBytes: fs.statSync(full).size });
}
if (found.length === 0) die('examples/ 下没有可用的 IR 样例');

const rank = (n) => {
  const i = FEATURED.indexOf(n);
  return i === -1 ? 999 : i;
};
found.sort((a, b) => (rank(a.name) - rank(b.name)) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

const samples = found.map(({ name, ir, irBytes }) => {
  const htmlPath = path.join(OUT_DIR, name + '.html');
  const animPath = path.join(OUT_DIR, name + '.anim.svg');
  const htmlBytes = fs.existsSync(htmlPath) ? fs.statSync(htmlPath).size : null;
  const anim = fs.existsSync(animPath);
  const info = INFO[name] || [name, '由 examples/' + name + '.json 生成的真实产物。'];
  // 卡片封面固定用「信息量最大的一帧」静态代表帧（内联 base64）：秒开、永不空白。
  // 不用 .anim.svg 做封面，是因为多数样例 t=0 元素尚未淡入（a=0），首屏会是一片黑框。
  let best = { t: 0, score: -1 };
  const dur = ir.dur || 1000;
  for (let k = 0; k <= 24; k++) {
    const t = Math.round((dur * k) / 24);
    const f = core.renderFrame(ir, t);
    let score = 0;
    for (const u of f.units) {
      if (!u.visible || u.opacity <= 0) continue;
      score += 1 + (u.kind === 'text' ? Math.min(4, (u.text || '').length / 8) : u.kind === 'rect' ? 0.5 : 0);
    }
    if (score >= best.score) best = { t, score };  // 并列取较晚时刻：进度条等已长开，封面更饱满
  }
  const svg = paint.paintSVG(core.renderFrame(ir, best.t));
  const thumb = Buffer.from(svg, 'utf8').toString('base64');
  return {
    name, title: info[0], desc: info[1],
    w: ir.w, h: ir.h, dur: ir.dur, fps: ir.fps,
    units: ir.units.length, keys: ir.keys.length,
    irKB: (irBytes / 1024).toFixed(1),
    htmlKB: htmlBytes ? (htmlBytes / 1024).toFixed(1) : null,
    anim, thumb, thumbAt: best.t,
    html: fs.existsSync(htmlPath),
  };
});

// before/after 左栏：与 table-regression.json 首尾帧一致的真实 diff（A-101 改数量、A-104 删除、新行淡入）
const tableIR = JSON.parse(fs.readFileSync(path.join(EXAMPLES_DIR, 'table-regression.json'), 'utf8'));
const tableBestSvg = paint.paintSVG(core.renderFrame(tableIR, tableIR.dur));
const tableBestThumb = Buffer.from(tableBestSvg, 'utf8').toString('base64');
void tableBestSvg;
const diffText = [
  '订单表前后对比（5 列 × 6 行）',
  '  id     item      qty     price  status',
  '  A-101  传感器     12 → 15  48.0   已发货   ~ 修改（数值跳变 + 焦点）',
  '- A-104  继电器      8          95.0   已取消   - 删除（淡出）',
  '+ 新行插入            ...                  淡入（其余行自动压暗 0.35）',
  '',
  '文本 diff 只告诉你「结果」。',
  '右边把它编译成动画：改动格跳焦点、删掉的一行淡出、',
  '新增的一行淡入，其余行自动压暗 —— 变化过程一眼看懂。',
].join('\n');

const css = `
:root{--bg:#f6f8fa;--panel:#ffffff;--line:#d0d7de;--fg:#1f2328;--dim:#656d76;--accent:#0969da}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);
  font:14px/1.6 system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
header{max-width:1120px;margin:0 auto;padding:34px 24px 18px}
h1{margin:0 0 8px;font-size:28px;letter-spacing:.2px}
.lead{margin:0 0 10px;font-size:15px;color:var(--fg)}
.muted{color:var(--dim);font-size:13px}
.cta{display:flex;gap:10px;flex-wrap:wrap;margin:14px 0}
.btn{display:inline-block;padding:7px 14px;border-radius:7px;border:1px solid var(--line);
  background:var(--panel);color:var(--fg);font-size:13px;font-weight:500}
.btn.primary{background:#1f6feb;border-color:#1f6feb;color:#fff}
.btn:hover{text-decoration:none;border-color:var(--accent)}
.code{margin:12px 0 0;padding:10px 14px;background:#0d1117;color:#e6edf3;border-radius:8px;
  font:12.5px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-x:auto}
main{max-width:1120px;margin:0 auto;padding:6px 24px 40px}
.section-title{margin:20px 0 10px;font-size:17px}
.ba{display:grid;grid-template-columns:1fr 1fr;gap:16px;align-items:stretch}
@media(max-width:820px){.ba{grid-template-columns:1fr}}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px 14px;display:flex;flex-direction:column}
.panel h3{margin:0 0 8px;font-size:13px;color:var(--dim);font-weight:600}
.diff{margin:0;padding:12px;background:#0d1117;color:#e6edf3;border-radius:8px;font:12px/1.65 ui-monospace,Menlo,Consolas,monospace;overflow-x:auto;flex:1}
.anim-box{margin:0;background:#0d1117;border-radius:8px;min-height:220px;display:flex;align-items:center;justify-content:center;flex:1;padding:6px}
.anim-box img{max-width:100%;max-height:280px;height:auto;display:block;margin:0 auto}
.pcap{margin:8px 0 0;font-size:12px;color:var(--dim)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;overflow:hidden;display:flex;flex-direction:column}
.card h3{margin:0;font-size:15px;color:var(--fg)}
.file{font-size:11px;color:var(--dim)}
.desc{margin:4px 0 0;font-size:12.5px;color:var(--dim);min-height:40px}
.thumb{background:#0d1117;border-bottom:1px solid var(--line);padding:10px;text-align:center}
.thumb img{width:100%;height:190px;object-fit:contain;display:block}
.body{padding:12px 14px;display:flex;flex-direction:column;gap:8px;flex:1}
.meta{display:flex;flex-wrap:wrap;gap:6px 12px;margin:0;font-size:12px;color:var(--dim)}
.links{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto;padding-top:6px}
.links a,.links span{font-size:12px;padding:4px 10px;border-radius:6px;border:1px solid var(--line);background:#f6f8fa;color:var(--fg)}
.links a:hover{border-color:var(--accent);color:var(--accent);text-decoration:none}
.links span.missing{opacity:.45}
footer{max-width:1120px;margin:0 auto;padding:0 24px 36px;color:var(--dim);font-size:12px}
`;

const cards = samples.map((s) => {
  const links = [
    s.html ? `<a href="./${esc(s.name)}.html">▶ 交互版（拖时间轴）</a>` : `<span class="missing">交互版未构建</span>`,
    s.anim ? `<a href="./${esc(s.name)}.anim.svg">◔ 播放动画</a>` : '',
  ].filter(Boolean).join('\n          ');
  const media = `<img src="data:image/svg+xml;base64,${s.thumb}" alt="${esc(s.title)} 代表帧（t=${s.thumbAt}ms）">`;
  return `    <article class="card">
      <div class="thumb">${media}</div>
      <div class="body">
        <div><h3>${esc(s.title)}</h3><div class="file">examples/${esc(s.name)}.json</div></div>
        <p class="desc">${esc(s.desc)}</p>
        <dl class="meta"><div>画布 ${esc(s.w)}×${esc(s.h)}</div><div>时长 ${esc(s.dur)} ms</div>${s.htmlKB ? `<div>单文件 ${esc(s.htmlKB)} KB</div>` : ''}</dl>
        <div class="links">${links}</div>
      </div>
    </article>`;
}).join('\n');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>evolve-compiler — 把前后变化演成一段动画</title>
<style>${css}</style>
</head>
<body>
<header>
  <h1>把「前后变化」演成一段动画</h1>
  <p class="lead">evolve-compiler 把任意前后状态序列编译成 <strong>约 18–26 KB 的单文件 HTML</strong>：零第三方运行时依赖、可拖时间轴、可直接嵌进 README / PR / 汇报。</p>
  <p class="muted">Two CSVs, a heap snapshot, a protocol trace — compiled into a tiny interactive animation that plays anywhere, offline.</p>
  <div class="cta">
    <a class="btn primary" href="./project-history.html">▶ 先看一段：项目自己的演进</a>
    <a class="btn" href="https://github.com/xyykmkefke/evolve-compiler">GitHub 仓库</a>
    <a class="btn" href="https://www.npmjs.com/package/evolve-compiler">npm 包</a>
  </div>
  <div class="code">npx evolve-compiler init work<br>npx evolve-compiler build work/my-first.json work/out --animated-svg</div>
  <p class="muted">卡片封面取该样例信息量最大的一帧（内联 SVG，离线即开）；点卡片上的「◔ 播放动画」看全过程，「▶ 交互版」可拖时间轴。</p>
</header>
<main>
  <h2 class="section-title">文本 diff vs 动画：差的就是「过程」</h2>
  <div class="ba">
    <div class="panel">
      <h3>文本 diff — 信息全对，但只有结果</h3>
      <pre class="diff">${esc(diffText)}</pre>
    </div>
    <div class="panel">
      <h3>编译成动画 — 一眼看出「怎么变的」（右侧为真实产物末帧）</h3>
      <div class="anim-box"><img src="data:image/svg+xml;base64,${tableBestThumb}" alt="表格回归代表帧"></div>
      <p class="pcap">真实样例 <code>table-regression</code> · <a href="./table-regression.anim.svg">▶ 直接播放动画 SVG</a> · <a href="./table-regression.html">▶ 交互版（拖时间轴 / 单步）</a></p>
    </div>
  </div>

  <h2 class="section-title">全部样例（共 ${samples.length} 份，点开即播）</h2>
  <div class="grid">
${cards}
  </div>
</main>
<footer>
  <p>本页由 <code>node scripts/build-index.mjs</code> 自动生成，请勿手改。仓库内 <code>examples/</code> 顶层 <code>*.json</code> 即全部样例。</p>
</footer>
</body>
</html>
`;

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, html, 'utf8');

const rel = path.relative(ROOT, outFile).split(path.sep).join('/');
console.log('built ' + rel + '  ' + Buffer.byteLength(html, 'utf8') + ' bytes  ' + samples.length + ' samples');
