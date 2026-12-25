#!/usr/bin/env node
/* evolve-compiler · 产物构成 / 求帧性能分析（Node，零第三方依赖、跨平台）
 *
 * 用法:
 *   node scripts/analyze.mjs                 # 体积表 + 默认两份 IR 的求帧曲线
 *   node scripts/analyze.mjs --json          # 机器可读结果（回归对比用）
 *   node scripts/analyze.mjs --ir examples/va-attribution.json   # 指定 IR（可重复）
 *   node scripts/analyze.mjs --synthetic 2000:200 --synthetic 10000:500  # 合成 IR（keys:units）
 *   node scripts/analyze.mjs --synthetic 10000:500 --emit .tmp-ir       # 把合成 IR 落盘（可 check-ir.py 校验）
 *
 * 体积拆分方式：产物是「按顺序拼接的 <script> 块」，逐块按已知标记定位：
 *   root.EvolveCore  -> 帧内核
 *   root.EvolvePaint -> 绘制发射器
 *   root.EvolveBundle-> bundle 编解码器（仅 keys>=100 时存在）
 *   含 "var here" 的块 -> 播放器运行时；块内 "var ir = " / "var b = " 之后到首个
 *   换行为 IR 数据（JSON.stringify 不产生换行，因此首个换行即数据结尾，不会误切）
 * 余量 = HTML 外壳（doctype/meta/body/块间换行）。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const core = require('../src/core/render.js');

const OUT_DIR = path.join(ROOT, 'examples', 'out');
const DEFAULT_IRS = ['examples/m0-stress.json', 'examples/m2-handover.json'];
const FPS_BUDGET_MS = 1000 / 60; // 16.666…
const SAMPLES = 200;

// ---------- 参数 ----------
const argv = process.argv.slice(2);
let asJson = false;
const irPaths = [];
const synthSpecs = [];
let emitDir = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--json') asJson = true;
  else if (a === '--synthetic') {
    const v = argv[++i] || '';
    const m = /^(\d+):(\d+)$/.exec(v);
    if (!m) die('--synthetic 需要 keys:units（如 2000:200）');
    synthSpecs.push([Number(m[1]), Number(m[2])]);
  } else if (a === '--emit') {
    emitDir = argv[++i];
    if (!emitDir) die('--emit 需要一个目录');
  }
  else if (a === '--ir') {
    const v = argv[++i];
    if (!v) die('--ir 需要一个文件路径');
    irPaths.push(v);
  } else if (a.startsWith('--ir=')) {
    irPaths.push(a.slice(5));
  } else if (a === '-h' || a === '--help') {
    console.log('用法: node scripts/analyze.mjs [--json] [--ir <file>]... [--synthetic keys:units]... [--emit <dir>]');
    process.exit(0);
  } else {
    die('未知参数: ' + a);
  }
}

function die(msg) {
  console.error('analyze: ' + msg);
  process.exit(2);
}

const bytes = (s) => Buffer.byteLength(s, 'utf8');
const gzipBytes = (s) => zlib.gzipSync(Buffer.from(s, 'utf8'), { level: 9 }).length;
const pct = (part, whole) => (whole > 0 ? (part / whole) * 100 : 0);

// ---------- 体积拆分 ----------
const SCRIPT_RE = /<script>([\s\S]*?)<\/script>/g;

function splitHTML(html) {
  const parts = { core: 0, paint: 0, bundle: 0, runtime: 0, ir: 0 };
  let scriptTotal = 0;
  let m;
  SCRIPT_RE.lastIndex = 0;
  while ((m = SCRIPT_RE.exec(html)) !== null) {
    const body = m[1];
    const n = bytes(body);
    scriptTotal += n;
    if (body.includes('root.EvolveCore')) {
      parts.core += n;
    } else if (body.includes('root.EvolvePaint')) {
      parts.paint += n;
    } else if (body.includes('root.EvolveBundle')) {
      parts.bundle += n;
    } else if (body.includes('var here')) {
      // 运行时块 = 播放器 + 内联 IR 数据：按首个换行切出数据段
      const init = body.match(/var (?:b|ir) = /);
      const dataStart = init ? init.index : 0;
      const hereIdx = body.indexOf('var here');
      const seg = body.slice(dataStart, hereIdx < 0 ? body.length : hereIdx);
      const nl = seg.indexOf('\n');
      const irLen = bytes(nl < 0 ? seg : seg.slice(0, nl + 1));
      let rtLen = n - irLen;
      const dataEnd = body.indexOf('var here');
      if (dataEnd >= 0) rtLen = bytes(body.slice(0, dataStart)) + bytes(body.slice(dataEnd));
      parts.ir += irLen;
      parts.runtime += rtLen;
    } else {
      parts.runtime += n; // 未知内联脚本归入 runtime，不丢字节
    }
  }
  const raw = bytes(html);
  const shell = Math.max(0, raw - scriptTotal);
  return {
    raw,
    shell,
    core: parts.core,
    paint: parts.paint,
    bundle: parts.bundle,
    runtime: parts.runtime, // 播放器（不含 IR 数据）
    ir: parts.ir,
  };
}

function analyzeArtifacts() {
  if (!fs.existsSync(OUT_DIR)) return [];
  const files = fs
    .readdirSync(OUT_DIR)
    .filter((f) => f.endsWith('.html') && f !== 'index.html')
    .sort();
  return files.map((f) => {
    const full = path.join(OUT_DIR, f);
    const html = fs.readFileSync(full, 'utf8');
    const s = splitHTML(html);
    // keys 数：从 IR 数据段里数 `"id":` 出现次数不准，改为按 IR 结构解码太重；
    // 用单位/关键帧的稳定特征：数据段中 `"t":` 的个数 ≈ keys 数（key 一定有 t）
    const d = html.match(/var (?:b|ir) = /);
    const hereIdx = html.indexOf('var here');
    const seg = d && hereIdx > 0 ? html.slice(d.index, hereIdx) : '';
    const keys = (seg.match(/"t":/g) || []).length;
    const runtimeTotal = s.runtime + s.core + s.paint + s.bundle;
    return {
      file: f,
      raw: s.raw,
      gzip: gzipBytes(html),
      core: s.core,
      paint: s.paint,
      bundle: s.bundle,
      runtime: s.runtime,
      runtimeTotal,
      ir: s.ir,
      shell: s.shell,
      keys,
      bytesPerKey: keys > 0 ? s.ir / keys : null,
      runtimeShare: pct(runtimeTotal, s.raw),
      irShare: pct(s.ir, s.raw),
      shellShare: pct(s.shell, s.raw),
      bundled: s.bundle > 0,
    };
  });
}

// ---------- 求帧性能 ----------
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

function measure(ir) {
  const n = SAMPLES;
  const dur = Number(ir.dur) || 0;
  // 预热，避免把 JIT 编译成本算进 p99
  for (let i = 0; i < 20; i++) core.renderFrame(ir, n > 0 ? (i / n) * dur : 0);
  const times = new Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1) * dur; // t 均匀采样 [0, dur]
    const a = process.hrtime.bigint();
    core.renderFrame(ir, t);
    const b = process.hrtime.bigint();
    times[i] = Number(b - a) / 1e6;
  }
  const sorted = times.slice().sort((x, y) => x - y);
  const p50 = percentile(sorted, 0.5);
  const p99 = percentile(sorted, 0.99);
  const max = sorted[sorted.length - 1];
  return {
    p50,
    p99,
    max,
    mean: times.reduce((s, v) => s + v, 0) / n,
    headroomMs: FPS_BUDGET_MS - p99,
    budgetUse: pct(p99, FPS_BUDGET_MS),
    samples: n,
  };
}

// 合成 IR：units 个单元、keys 个关键帧，均摊在 ceil(keys/units) 个时间点上，线性/缓动交替、两套样式。
// 与 docs/scale-and-performance.md 的 2000 / 10000 keys 两行同口径；产出过 check-ir.py（--emit 可自行验证）。
function synthIR(keys, units) {
  const W = 960, H = 540, DUR = 4200, FPS = 30;
  const ease = [{ id: 'e_lin', type: 'linear' }, { id: 'e_eio', type: 'cubic-bezier', args: [0.42, 0, 0.58, 1] }];
  const styles = [
    { id: 's_base', fill: '#e6edf3', fontFamily: 'monospace', fontSize: 14 },
    { id: 's_hot', fill: '#4ec9b0', fontFamily: 'monospace', fontSize: 14 },
  ];
  const us = [];
  for (let i = 0; i < units; i++) us.push({ id: 'u' + i, kind: i % 3 === 0 ? 'text' : 'rect' });
  const ks = [];
  const stops = Math.max(1, Math.ceil(keys / units));
  for (let k = 0; k < keys; k++) {
    const u = k % units;
    const stop = Math.floor(k / units);
    const t = stops > 1 ? Math.round((stop / (stops - 1)) * DUR) : 0;
    const col = u % 8, row = Math.floor(u / 8);
    const key = {
      id: 'u' + u, t: t,
      x: 24 + col * 112 + stop * 3, y: 18 + row * 46 + (stop % 2) * 2,
      a: 1, s: 1 + 0.02 * stop, focus: stop !== 0, z: stop === 0 ? 2 : 0,
      st: stop % 2 === 0 ? 's_base' : 's_hot', e: stop % 2 === 0 ? 'e_lin' : 'e_eio',
    };
    if (us[u].kind === 'text') key.text = 'key ' + k + ' unit ' + u;
    ks.push(key);
  }
  return { v: 1, w: W, h: H, fps: FPS, dur: DUR, ease: ease, styles: styles, units: us, keys: ks };
}

function analyzeFrames() {
  const userGiven = irPaths.length > 0;
  const targets = userGiven ? irPaths : DEFAULT_IRS;
  const out = [];
  for (const rel of targets) {
    // 用户显式给的路径按当前工作目录解析；默认样例锚定仓库根，任意目录下都能跑
    const full = path.isAbsolute(rel) ? rel : path.resolve(userGiven ? process.cwd() : ROOT, rel);
    if (!fs.existsSync(full)) {
      out.push({ file: rel, error: '文件不存在' });
      continue;
    }
    let ir;
    try {
      ir = JSON.parse(fs.readFileSync(full, 'utf8'));
    } catch (e) {
      out.push({ file: rel, error: 'JSON 解析失败: ' + e.message });
      continue;
    }
    const keys = Array.isArray(ir.keys) ? ir.keys.length : 0;
    const units = Array.isArray(ir.units) ? ir.units.length : 0;
    out.push({ file: rel, path: full, w: ir.w, h: ir.h, dur: ir.dur, units, keys, ...measure(ir) });
  }
  for (const spec of synthSpecs) {
    const keys = spec[0], units = spec[1];
    const ir = synthIR(keys, units);
    const label = 'synthetic ' + keys + ' keys / ' + units + ' units';
    if (emitDir) {
      fs.mkdirSync(emitDir, { recursive: true });
      const f = path.join(emitDir, 'synthetic-' + keys + 'x' + units + '.json');
      fs.writeFileSync(f, JSON.stringify(ir));
      out.push({ file: label, path: f, w: ir.w, h: ir.h, dur: ir.dur, units, keys, ...measure(ir) });
    } else {
      out.push({ file: label, w: ir.w, h: ir.h, dur: ir.dur, units, keys, ...measure(ir) });
    }
  }
  return out;
}

// ---------- 输出 ----------
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
function width(s) {
  let w = 0;
  for (const ch of String(s)) w += WIDE.test(ch) ? 2 : 1;
  return w;
}
function pad(s, w, right) {
  const d = w - width(s);
  return d <= 0 ? String(s) : right ? ' '.repeat(d) + s : s + ' '.repeat(d);
}
function table(headers, rows, aligns) {
  const widths = headers.map((h, i) =>
    Math.max(width(h), ...rows.map((r) => width(r[i] === undefined ? '' : r[i])))
  );
  const line = (cells) =>
    cells.map((c, i) => pad(c === undefined ? '' : c, widths[i], aligns?.[i] === 'r')).join('  ');
  return [line(headers), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(line)].join('\n');
}

const kb = (n) => (n / 1024).toFixed(1) + 'K';
const f2 = (n) => n.toFixed(2);

const artifacts = analyzeArtifacts();
const frames = analyzeFrames();

const report = {
  generatedBy: 'scripts/analyze.mjs',
  node: process.version,
  platform: process.platform,
  fpsBudgetMs: FPS_BUDGET_MS,
  samples: SAMPLES,
  artifacts,
  frames,
};

if (asJson) {
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  process.exit(0);
}

console.log('evolve-compiler 体积/性能分析  node ' + process.version + ' · ' + process.platform);
console.log('');

if (artifacts.length === 0) {
  console.log('产物构成：examples/out 下没有 .html 产物（先跑 node scripts/build.js）');
} else {
  console.log('## 1. 产物构成（raw / gzip 与三段占比，占比按 raw 计）');
  console.log(
    table(
      ['文件', 'raw', 'gzip', 'runtime', 'IR', '外壳', '每key边际', 'keys'],
      artifacts.map((a) => [
        a.file,
        kb(a.raw),
        kb(a.gzip),
        a.runtimeShare.toFixed(1) + '%',
        a.irShare.toFixed(1) + '%',
        a.shellShare.toFixed(1) + '%',
        a.bytesPerKey == null ? '-' : f2(a.bytesPerKey) + 'B',
        String(a.keys),
      ]),
      ['l', 'r', 'r', 'r', 'r', 'r', 'r', 'r']
    )
  );
  const rtAvg = artifacts.reduce((s, a) => s + a.runtimeTotal, 0) / artifacts.length;
  const perKey = artifacts.filter((a) => a.bytesPerKey != null);
  const pkAvg = perKey.length ? perKey.reduce((s, a) => s + a.bytesPerKey, 0) / perKey.length : 0;
  console.log('');
  console.log(
    '  固定开销（runtime 三段均值）约 ' + kb(rtAvg) + 'B；每 key 边际约 ' + f2(pkAvg) +
    'B raw（IR 数据段 ÷ keys）。'
  );
}

console.log('');
console.log('## 2. 求帧性能（t 均匀采样 ' + SAMPLES + ' 次，60fps 预算 16.7ms）');
const frameRows = frames.map((f) => {
  if (f.error) return [f.file, '-', '-', '-', '-', f.error];
  return [
    f.file,
    f.units + 'u/' + f.keys + 'k',
    f2(f.p50),
    f2(f.p99),
    f2(f.max),
    (f.headroomMs >= 0 ? '余 ' : '超 ') + f2(Math.abs(f.headroomMs)) + 'ms (' + f.budgetUse.toFixed(0) + '%)',
  ];
});
console.log(
  table(['IR', '规模', 'p50', 'p99', 'max', '16.7ms 余量'], frameRows, ['l', 'l', 'r', 'r', 'r', 'r'])
);
console.log('');
console.log('  单位：ms。p99 余量为正表示 60fps 下仍有余量；占比为 p99 占 16.7ms 的比例。');
console.log('  提示：--json 输出同一批数字，便于与历史结果做回归对比。');
