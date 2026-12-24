/* evolve-compiler · 构建入口（Node，零第三方依赖）
 * 用法: node scripts/build.js <ir.json> <outdir> [--animated-svg]
 * 产出: <outdir>/<name>.html （单文件互动组件）
 *       <outdir>/<name>.svg  （t=0 静态帧，消费同一 FrameDesc）
 *       <outdir>/<name>.anim.svg （可选：SMIL 动画 SVG，--animated-svg）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const core = require('../src/core/render.js');
const paint = require('../src/exporters/paint.js');
const html = require('../src/exporters/html.js');
const svg = require('../src/exporters/svg.js');

const args = process.argv.slice(2);
const irPath = args[0];
const outDir = args[1];
const animated = args.indexOf('--animated-svg') >= 0;
if (!irPath || !outDir) {
  console.error('用法: node scripts/build.js <ir.json> <outdir> [--animated-svg]');
  process.exit(2);
}

// 门禁 1（schema v1.1）：任何产物写入前先校验 IR，失败即不写入
function validateIR(file) {
  const checker = path.join(__dirname, 'check-ir.py');
  let res = spawnSync('python', [checker, file], { stdio: 'inherit' });
  if (res.error && res.error.code === 'ENOENT') {
    res = spawnSync('python3', [checker, file], { stdio: 'inherit' });
  }
  if (res.error) {
    console.error('IR 校验无法执行:', res.error.message);
    process.exit(1);
  }
  if (res.status !== 0) {
    console.error('构建中止：IR 校验未通过，未写入任何产物');
    process.exit(res.status || 1);
  }
}

validateIR(irPath);

let ir;
try {
  ir = JSON.parse(fs.readFileSync(irPath, 'utf8'));
} catch (e) {
  console.error('IR 读取失败:', e.message);
  process.exit(1);
}
const name = path.basename(irPath, path.extname(irPath));

const htmlOut = html.buildHTML(ir);
const frame0 = core.renderFrame(ir, 0);
const svgOut = paint.paintSVG(frame0);
const animOut = animated ? svg.paintAnimatedSVG(ir) : null;

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, name + '.html'), htmlOut, 'utf8');
fs.writeFileSync(path.join(outDir, name + '.svg'), svgOut, 'utf8');

console.log('built', name + '.html', Buffer.byteLength(htmlOut, 'utf8'), 'bytes;',
  name + '.svg', Buffer.byteLength(svgOut, 'utf8'), 'bytes');

if (animated) {
  fs.writeFileSync(path.join(outDir, name + '.anim.svg'), animOut, 'utf8');
  const raw = Buffer.byteLength(animOut, 'utf8');
  const gz = zlib.gzipSync(Buffer.from(animOut, 'utf8'), { level: 9 }).length;
  const frames = (animOut.match(/id="evolve_f_\d+"/g) || []).length;
  console.log('built', name + '.anim.svg', 'raw=' + raw + 'B',
    'gzip=' + gz + 'B', 'frames=' + frames);
}
