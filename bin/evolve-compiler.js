#!/usr/bin/env node
/* evolve-compiler · CLI 入口（零第三方依赖）
 * 用法:
 *   evolve-compiler build <ir.json> <outdir> [--animated-svg]
 *   evolve-compiler check <ir.json>
 *   evolve-compiler --help | --version
 * 说明: build/check 委托仓库自带的 scripts/build.js 与 scripts/check-ir.py，
 *       二者仅依赖 Node / Python 标准库；IR 校验失败即不写入任何产物。
 */
'use strict';
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const cmd = argv[0];

function run(script, args, python) {
  const bin = python ? (python === 'py' ? 'py' : 'python') : process.execPath;
  const fullArgs = python ? [script, ...args] : [script, ...args];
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

function help() {
  process.stdout.write([
    'evolve-compiler — 通用「过程演进动画」编译器',
    '',
    '用法:',
    '  evolve-compiler build <ir.json> <outdir> [--animated-svg]',
    '      校验 IR 并输出 <outdir>/<name>.html（单文件互动组件）、',
    '      <name>.svg（t=0 静态帧）；--animated-svg 追加 SMIL 动画 SVG。',
    '  evolve-compiler check <ir.json>',
    '      仅校验 IR，符合 schema v1.4（兼容 v1.1/v1.2/v1.3）。',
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
} else if (cmd === '--version' || cmd === '-v') {
  process.stdout.write(require(path.join(ROOT, 'package.json')).version + '\n');
  process.exit(0);
} else if (cmd === '--help' || cmd === '-h' || !cmd) {
  help();
} else {
  console.error('未知命令:', cmd, '（用 --help 查看用法）');
  process.exit(2);
}
