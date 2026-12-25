#!/usr/bin/env node
/* evolve-compiler · README 顶部自动播放 banner 生成器（Node，零第三方依赖）
 *
 * 用法: node scripts/build-banner.mjs [--in examples/out/va-attribution.anim.svg]
 *                                     [--out docs/assets/readme-banner.svg]
 *                                     [--hold-ms 700]
 *
 * 判据：README 顶部一段自动播放动画，「用真实产物生成，不用外部截图」。
 * 因此本脚本不绘制任何图形，只消费已构建的真实产物 `<name>.anim.svg`
 * （由 src/exporters/svg.js 的 paintAnimatedSVG 逐帧 renderFrame → paintSVG 生成），
 * 把其中的离散帧组重排为**循环播放**的 SMIL `<animate calcMode="discrete">`：
 *   - 保留原 SVG 的 width/height/viewBox 与每帧绘制主体（剥离原 <set> 切换标签）
 *   - 每帧开始时刻取自原 <set begin="X s">，与真实产物时间轴一致
 *   - 末帧后追加 hold-ms 停留（默认 700ms），随后无缝回到首帧循环
 *
 * 不改动 paintAnimatedSVG 与 examples/out 任何产物，避免触碰产物确定性基线。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');

const DEFAULT_IN = path.join(ROOT, 'examples', 'out', 'va-attribution.anim.svg');
const DEFAULT_OUT = path.join(ROOT, 'docs', 'assets', 'readme-banner.svg');

const argv = process.argv.slice(2);
function opt(name, dflt) {
  const i = argv.indexOf(name);
  if (i < 0) return dflt;
  const v = argv[i + 1];
  if (!v) die(`${name} 需要一个值`);
  return v;
}
function die(msg) {
  process.stderr.write('build-banner: ' + msg + '\n');
  process.exit(2);
}

const inFile = path.resolve(process.cwd(), opt('--in', path.relative(ROOT, DEFAULT_IN)));
const outFile = path.resolve(process.cwd(), opt('--out', path.relative(ROOT, DEFAULT_OUT)));
const holdMs = Number(opt('--hold-ms', '700'));
if (!(holdMs >= 0)) die('--hold-ms 必须 >= 0');

if (!fs.existsSync(inFile)) die(`真实产物不存在: ${inFile}（先运行 build.js --animated-svg）`);
const src = fs.readFileSync(inFile, 'utf8');

const svgOpen = src.match(/^<svg[^>]*>/);
if (!svgOpen) die('输入不是有效的 SVG（缺少根 <svg> 标签）');
const openTag = svgOpen[0];

const meta = src.match(/<!-- evolve-compiler SMIL: ([^\n]+) -->/);
if (!meta) die('输入缺少 evolve-compiler SMIL 元信息注释，不是本项目真实产物');
const durMatch = meta[1].match(/\bdur=([\d.]+)ms\b/);
if (!durMatch) die('无法从元信息解析 dur');
const durMs = Number(durMatch[1]);

const frames = [];
const gRe = /<g id="evolve_f_(\d+)"[^>]*>([\s\S]*?)<\/g>/g;
let m;
while ((m = gRe.exec(src)) !== null) {
  const setRe = /<set[^>]*\bbegin="([\d.]+) s"[^>]*\/>/g;
  const s = setRe.exec(m[2]);
  if (!s) die(`第 ${m[1]} 帧缺少 begin 信息，无法对齐时间轴`);
  const beginSec = Number(s[1]);
  // 剥离全部 <set> 切换标签，保留纯绘制内容（含首帧 #0d1117 全幅底板）
  const body = m[2].replace(/<set[^>]*\/>/g, '');
  frames.push({ index: Number(m[1]), beginMs: beginSec * 1000, body });
}
if (frames.length < 2) die('帧数不足（<2），不适合作为自动播放 banner');

// 原产物的全幅 #0d1117 底板只在首帧内部；重排为首帧隐藏后底板会随之消失，
// 因此提取出来放到最底层常驻显示，保证整个动画背景恒定。
const bgRe = /^<rect x="0" y="0" width="\d+" height="\d+" fill="#0d1117"\/>/;
const bgMatch = frames[0].body.match(bgRe);
if (!bgMatch) die('首帧缺少 #0d1117 全幅底板，无法保证重排后背景恒定');
const bgRect = bgMatch[0];
frames[0].body = frames[0].body.slice(bgRect.length);

// 周期 = 原时长 + 末帧停留，保证总时长 > 末帧开始时刻（keyTimes 严格递增）
const totalMs = durMs + holdMs;
const n = frames.length;

// 末帧区间终点为 totalMs；其余帧的终点为下一帧的 begin
function fmtSec(ms) {
  const s = (ms / 1000).toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  return s || '0';
}
function ratio(ms) {
  const r = Number((ms / totalMs).toFixed(6)).toString();
  return r;
}

const parts = [openTag, `<g id="evolve_banner_bg">${bgRect}</g>`];
parts.push(
  `<!-- evolve-compiler banner: 由真实产物 ${path.relative(ROOT, inFile).split(path.sep).join('/')} 重排为循环播放（${n} 帧，周期 ${totalMs}ms）；勿手改 -->`
);
for (let i = 0; i < n; i++) {
  const f = frames[i];
  const start = f.beginMs;
  const end = i + 1 < n ? frames[i + 1].beginMs : totalMs;
  let animate;
  if (i === 0) {
    // 首帧：start=0，显示到 end，之后隐藏到周期末（keyTimes 末值取 1 以满足规范）
    animate = `<animate attributeName="display" calcMode="discrete" values="inline;none;none" keyTimes="0;${ratio(end)};1" dur="${fmtSec(totalMs)}s" repeatCount="indefinite"/>`;
  } else if (i === n - 1) {
    // 末帧：start 起显示并持续至周期结束（无缝衔接首帧），keyTimes 为 0;s;1
    animate = `<animate attributeName="display" calcMode="discrete" values="none;inline;inline" keyTimes="0;${ratio(start)};1" dur="${fmtSec(totalMs)}s" repeatCount="indefinite"/>`;
  } else {
    animate = `<animate attributeName="display" calcMode="discrete" values="none;inline;none;none" keyTimes="0;${ratio(start)};${ratio(end)};1" dur="${fmtSec(totalMs)}s" repeatCount="indefinite"/>`;
  }
  const init = i === 0 ? 'inline' : 'none';
  parts.push(`<g id="evolve_banner_f_${i}" display="${init}">${f.body}${animate}</g>`);
}
parts.push('</svg>');

const out = parts.join('');
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, out, 'utf8');

const relIn = path.relative(ROOT, inFile).split(path.sep).join('/');
const relOut = path.relative(ROOT, outFile).split(path.sep).join('/');
console.log(`built ${relOut}  ${Buffer.byteLength(out, 'utf8')} bytes  帧=${n}  周期=${totalMs}ms  来源=${relIn}`);
