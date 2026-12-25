#!/usr/bin/env node
/* evolve-compiler · GitHub Action 构建核心（Node，零第三方依赖）
 *
 * 用法: node scripts/action-build.mjs <ir.json> <outdir> [--tier toy|stress] [--animated-svg]
 *
 * 退出码语义（pass / warn / block）：
 *   0  pass — IR 合法、产物已生成且通过体积与隔离门禁
 *   1  warn — IR 合法、产物已生成，但未通过体积门禁（可用但超标）
 *   2  block — IR 非法或构建失败，拒绝写入任何产物
 *
 * 同时把 status / exit_code / html / static_svg / animated_svg 写入
 * GITHUB_OUTPUT（若该环境变量存在），供 composite action 作为 outputs 透传。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const irPath = argv[0];
const outDir = argv[1];
const tier = (argv.indexOf('--tier') >= 0) ? argv[argv.indexOf('--tier') + 1] : 'toy';
const animated = argv.indexOf('--animated-svg') >= 0;

function emit(pairs) {
  const file = process.env.GITHUB_OUTPUT;
  if (!file) return;
  const lines = Object.entries(pairs).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
  fs.appendFileSync(file, lines, 'utf8');
}

function finish(status, code, extras = {}) {
  emit({ status, exit_code: String(code), ...extras });
  process.stdout.write(`[evolve-compiler] ${status} (exit ${code})\n`);
  process.exit(code);
}

if (!irPath || !outDir) {
  process.stderr.write('用法: node scripts/action-build.mjs <ir.json> <outdir> [--tier toy|stress] [--animated-svg]\n');
  finish('block', 2);
}
if (!['toy', 'stress'].includes(tier)) {
  process.stderr.write(`未知档位: ${tier}（应为 toy 或 stress）\n`);
  finish('block', 2);
}

function findPython() {
  for (const name of ['python', 'python3', 'py']) {
    const r = spawnSync(name, ['--version'], { stdio: 'ignore' });
    if (!r.error && r.status === 0) return name;
  }
  return null;
}

// 1) IR 校验：失败即 block，绝不进入构建（build.js 亦有「失败即不写入」门禁）
const py = findPython();
if (!py) {
  process.stderr.write('找不到 Python 3（check-ir.py / check-artifact.py 需要）\n');
  finish('block', 2);
}
const checkIR = spawnSync(py, [path.join(ROOT, 'scripts', 'check-ir.py'), irPath],
  { stdio: 'inherit', encoding: 'utf8' });
if (checkIR.error || checkIR.status !== 0) {
  process.stderr.write('IR 校验未通过，拒绝构建（block）\n');
  finish('block', 2);
}

// 2) 构建（HTML + 静态 SVG，可选 SMIL 动画 SVG）
const buildArgs = [path.join(ROOT, 'scripts', 'build.js'), irPath, outDir];
if (animated) buildArgs.push('--animated-svg');
const build = spawnSync(process.execPath, buildArgs, { stdio: 'inherit', encoding: 'utf8' });
if (build.error || build.status !== 0) {
  process.stderr.write('构建失败（block）\n');
  finish('block', 2);
}

const name = path.basename(irPath, path.extname(irPath));
const html = path.join(outDir, name + '.html');
const staticSvg = path.join(outDir, name + '.svg');
const animSvg = path.join(outDir, name + '.anim.svg');
const extras = {
  html,
  static_svg: staticSvg,
  animated_svg: animated ? animSvg : '',
};

// 3) 产物门禁：体积/隔离不过 → warn（产物已生成，可用但超标）
const checkArt = spawnSync(py, [path.join(ROOT, 'scripts', 'check-artifact.py'), html, '--tier', tier],
  { stdio: 'inherit', encoding: 'utf8' });
if (checkArt.error || checkArt.status !== 0) {
  process.stderr.write('产物门禁未通过，标记 warn（产物已生成但超标）\n');
  finish('warn', 1, extras);
}
finish('pass', 0, extras);
