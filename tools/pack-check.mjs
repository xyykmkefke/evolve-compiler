#!/usr/bin/env node
/* evolve-compiler · npm 包体检（Node，零第三方依赖）
 *
 * 检查项：
 *   1. 文件数 ≤ 30
 *   2. 解包总字节 ≤ 2 MB
 *   3. 语料/测试/文档/临时目录不得入包（examples/ tests/ docs/ .github/ .tmp-browser/）
 *   4. 必需文件齐全（bin、src/core、src/exporters、scripts/build.js、scripts/check-ir.py、README、LICENSE）
 *   5. 无第三方运行时依赖（package.json 无 dependencies）
 *
 * 用法: node tools/pack-check.mjs
 * 通过 `npm pack --dry-run --json` 获取实际入包清单，不产生 tarball。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const out = (s) => process.stdout.write(Buffer.from(String(s) + '\n', 'utf8'));

const MAX_FILES = 30;
const MAX_BYTES = 2 * 1024 * 1024;
const FORBIDDEN = ['examples/', 'tests/', 'docs/', '.github/', '.tmp-browser/', '.workbuddy-ai/'];
const REQUIRED = [
  'package.json',
  'bin/evolve-compiler.js',
  'src/core/render.js',
  'src/exporters/html.js',
  'src/exporters/paint.js',
  'src/exporters/svg.js',
  'src/exporters/bundle.js',
  'src/exporters/video.js',
  'src/adapter/kit.js',
  'src/ir/schema.md',
  'scripts/build.js',
  'scripts/check-ir.py',
  'scripts/frames.js',
  'README.md',
  'llms.txt',
  'LICENSE'
];

const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const res = spawnSync(npmBin, ['pack', '--dry-run', '--json'], {
  cwd: ROOT, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, shell: process.platform === 'win32'
});
if (res.status !== 0 || res.error) {
  out('✗ npm pack --dry-run 失败: ' + (res.error?.message || res.stderr || res.stdout));
  process.exit(1);
}

let info;
try { info = JSON.parse(res.stdout)[0]; }
catch (e) { out('✗ 无法解析 npm pack 输出: ' + e.message); process.exit(1); }

const files = (info.files || []).map((f) => f.path.replace(/\\/g, '/'));
const totalBytes = info.unpackedSize || files.reduce((a, f) => a + fs.statSync(path.join(ROOT, f)).size, 0);
const problems = [];

if (files.length > MAX_FILES) problems.push(`文件数 ${files.length} > ${MAX_FILES}`);
if (totalBytes > MAX_BYTES) problems.push(`解包体积 ${totalBytes} B > ${MAX_BYTES} B`);
for (const f of files) {
  for (const bad of FORBIDDEN) {
    if (f.startsWith(bad)) problems.push(`语料/非运行时文件入包: ${f}`);
  }
}
const fileSet = new Set(files);
for (const r of REQUIRED) if (!fileSet.has(r)) problems.push(`缺少必需文件: ${r}`);

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
  problems.push('package.json 含第三方 dependencies，违反零依赖约束');
}

out(`npm 包体检 · ${pkg.name}@${pkg.version} · ${files.length} 文件 / ${info.unpackedSize ?? totalBytes} B 解包 / ${info.size ?? '?'} B tarball`);
if (problems.length === 0) {
  out('✓ 文件数 / 体积 / 语料排除 / 必需文件 / 零依赖 全部通过');
  process.exit(0);
}
out('✗ 发现 ' + problems.length + ' 项问题:');
for (const p of problems) out('    - ' + p);
process.exit(1);
