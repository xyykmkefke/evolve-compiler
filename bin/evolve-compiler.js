#!/usr/bin/env node
/* evolve-compiler · CLI 入口（零第三方依赖）
 * 用法:
 *   evolve-compiler build <ir.json> <outdir> [--animated-svg]
 *   evolve-compiler check <ir.json>
 *   evolve-compiler frames <ir.json> [--at 0,500,1000] [--json]
 *   evolve-compiler init [dir]
 *   evolve-compiler --help | --version
 * 说明: build/check/frames 委托仓库自带的 scripts/*，仅依赖 Node / Python 标准库；
 *       IR 校验失败即不写入任何产物。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const cmd = argv[0];

function run(script, args, python) {
  const bin = python ? (python === 'py' ? 'py' : 'python') : process.execPath;
  const fullArgs = [script, ...args];
  // 不覆盖 cwd：用户传入的相对 IR 路径应相对于其当前目录解析；
  // build.js / check-ir.py 自身用 __dirname 定位依赖，与 cwd 无关。
  const res = spawnSync(bin, fullArgs, { stdio: 'inherit' });
  if (res.error) {
    if (res.error.code === 'ENOENT' && python === 'python') {
      return run(script, args, 'py');
    }
    console.error('命令执行失败:', res.error.message);
    process.exit(1);
  }
  process.exit(res.status || 0);
}

// 最小可运行模板（与 README「写你自己的第一份动画（5 分钟）」same；4 个 key，w/h 与 fill 插值）
const TEMPLATE = {
  v: 1, w: 480, h: 220, fps: 30, dur: 1200,
  ease: [{ id: 'eio', type: 'cubic-bezier', args: [0.42, 0, 0.58, 1] }],
  styles: [
    { id: 'box', fill: '#1f6feb', fontFamily: 'monospace', fontSize: 14 },
    { id: 'cap', fill: '#e6e6e6', fontFamily: 'monospace', fontSize: 14 }
  ],
  units: [{ id: 'u_box', kind: 'rect' }, { id: 'u_cap', kind: 'text' }],
  keys: [
    { id: 'u_box', t: 0, x: 60, y: 100, w: 20, h: 20, a: 1, s: 1, fill: '#1f6feb', st: 'box', e: 'eio' },
    { id: 'u_box', t: 1200, x: 360, y: 100, w: 80, h: 20, a: 1, s: 1, fill: '#3fb950' },
    { id: 'u_cap', t: 0, x: 60, y: 140, a: 1, s: 1, st: 'cap', text: 'start', e: 'eio' },
    { id: 'u_cap', t: 1200, x: 360, y: 140, a: 1, s: 1, st: 'cap', text: 'done' }
  ]
};

function init(dir) {
  const out = path.resolve(dir || '.');
  try {
    fs.mkdirSync(out, { recursive: true });
    const f = path.join(out, 'my-first.json');
    if (fs.existsSync(f)) {
      console.error('已存在，不覆盖: ' + f);
      process.exit(1);
    }
    fs.writeFileSync(f, JSON.stringify(TEMPLATE, null, 2) + '\n', 'utf8');
  } catch (e) {
    console.error('init 失败: ' + e.message);
    process.exit(1);
  }
  const irFile = path.join(dir || '.', 'my-first.json');
  const outDir = path.join(dir || '.', 'out');
  process.stdout.write('已写入 ' + irFile + '\n');
  // 提示必须与真实写入路径一致：指定 dir 时不能省略前缀，否则照抄命令会找不到文件
  process.stdout.write('下一步: evolve-compiler check ' + irFile + '\n');
  process.stdout.write('        evolve-compiler build ' + irFile + ' ' + outDir + ' --animated-svg\n');
  process.exit(0);
}

function help() {
  process.stdout.write([
    'evolve-compiler — 通用「过程演进动画」编译器',
    '',
    '用法:',
    '  evolve-compiler build <ir.json> <outdir> [--animated-svg]',
    '      校验 IR 并输出 <outdir>/<name>.html（单文件互动组件）、',
    '      <name>.svg（t=0 静态帧）；--animated-svg 追加 SMIL 动画 SVG。',
    '  evolve-compiler check <ir.json>',
    '      仅校验 IR，符合 schema v1.5（兼容 v1.1/v1.2/v1.3/v1.4）。',
    '  evolve-compiler frames <ir.json> [--at 0,500,1000] [--json]',
    '      帧回喂：把某时刻的 FrameDesc 打成 JSON / 摘要（给人和 AI agent 看）。',
    '  evolve-compiler init [dir]',
    '      写一份最小的 my-first.json 模板（默认当前目录）。',
    '  evolve-compiler --version',
    '  evolve-compiler --help',
    '',
    '依赖: Node >= 18 与 Python 3（均仅用标准库，零第三方依赖）。',
    '文档: https://github.com/xyykmkefke/evolve-compiler',
    ''
  ].join('\n'));
  process.exit(0);
}

if (cmd === 'build') {
  const rest = argv.slice(1);
  if (rest.length < 2) {
    console.error('用法: evolve-compiler build <ir.json> <outdir> [--animated-svg]');
    process.exit(2);
  }
  run(path.join(ROOT, 'scripts', 'build.js'), rest);
} else if (cmd === 'check') {
  const rest = argv.slice(1);
  if (rest.length < 1) {
    console.error('用法: evolve-compiler check <ir.json>');
    process.exit(2);
  }
  run(path.join(ROOT, 'scripts', 'check-ir.py'), rest, 'python');
} else if (cmd === 'frames') {
  const rest = argv.slice(1);
  if (rest.length < 1) {
    console.error('用法: evolve-compiler frames <ir.json> [--at 0,500,1000] [--json]');
    process.exit(2);
  }
  run(path.join(ROOT, 'scripts', 'frames.js'), rest);
} else if (cmd === 'init') {
  init(argv[1]);
} else if (cmd === '--version' || cmd === '-v') {
  process.stdout.write(require(path.join(ROOT, 'package.json')).version + '\n');
  process.exit(0);
} else if (cmd === '--help' || cmd === '-h' || !cmd) {
  help();
} else {
  console.error('未知命令:', cmd, '（用 --help 查看用法）');
  process.exit(2);
}