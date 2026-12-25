#!/usr/bin/env node
/* evolve-compiler · Adapter 产出 IR 的一致性体检（Node 零第三方依赖）
 *
 * 用法: node scripts/adapter-conformance.mjs <ir.json> [--tier toy|stress] [--json]
 *
 * 对一份 Adapter 产出的 IR 跑「接入契约」的最小套件（5 项）：
 *   1. IR 校验           check-ir.py              （schema v1.4，向后兼容 v1.1–v1.3）
 *   2. 构建三件           build.js --animated-svg  到临时目录（不写 examples/out）
 *   3. 产物门禁           check-artifact.py --tier toy|stress（体积 + 零依赖 + 隔离）
 *   4. 确定性            再构建一次，三件逐字节一致
 *   5. 幂等自检          同一 IR 两次 check-ir 结论一致（无随机/时钟依赖）
 *
 * 退出码: 0 全过 · 1 有失败项 · 2 用法 / 读文件错。
 * 说明: 这个脚本**不改 IR**、不评判「内容好坏」——只回答「这份 IR 能不能被编译器吃下并产出合规产物」。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function opt(name, dflt) {
  const i = process.argv.indexOf(name);
  return i < 0 ? dflt : process.argv[i + 1];
}
const argv = process.argv.slice(2);
const irPath = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1] === '--tier'));
const tier = opt('--tier', 'toy');
const asJson = argv.includes('--json');

if (!irPath) {
  console.error('用法: node scripts/adapter-conformance.mjs <ir.json> [--tier toy|stress] [--json]');
  process.exit(2);
}
if (!fs.existsSync(irPath)) {
  console.error('找不到 IR 文件: ' + irPath);
  process.exit(2);
}
if (!['toy', 'stress'].includes(tier)) {
  console.error('--tier 只能是 toy 或 stress');
  process.exit(2);
}

function pythonArgs(script, args) {
  // 与 build.js 同一约定：先 python，再 python3
  const tries = ['python', 'python3'];
  for (const py of tries) {
    const r = spawnSync(py, [script, ...args], { cwd: ROOT, encoding: 'utf8' });
    if (!r.error) return r;
  }
  return { status: 1, stdout: '', stderr: 'python 不可用' };
}

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail || '' });
}

const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

// 1 + 5：校验器（两次，结果须一致）
const absIr = path.resolve(irPath);
const check1 = pythonArgs(path.join(ROOT, 'scripts', 'check-ir.py'), [absIr]);
const check2 = pythonArgs(path.join(ROOT, 'scripts', 'check-ir.py'), [absIr]);
const checkOk = check1.status === 0;
record('IR 校验', checkOk, (check1.stdout || '').trim().split('\n').pop() || (check1.stderr || '').trim());
if (checkOk) record('校验幂等', check2.status === 0 && (check1.stdout || '') === (check2.stdout || ''), '两次 check-ir 输出一致');

let build = { status: 1 };
const artifacts = {};
if (checkOk) {
  // 2：两次构建到两个临时目录
  const dirs = [fs.mkdtempSync(path.join(os.tmpdir(), 'evolve-conf-')), fs.mkdtempSync(path.join(os.tmpdir(), 'evolve-conf-'))];
  const outs = [];
  for (const d of dirs) {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build.js'), path.resolve(irPath), d, '--animated-svg'],
      { encoding: 'utf8' });
    outs.push(r);
  }
  build = outs[0];
  const name = path.basename(irPath).replace(/\.json$/i, '');
  const names = [name + '.html', name + '.svg', name + '.anim.svg'];
  const missing = names.filter((n) => !fs.existsSync(path.join(dirs[0], n)));
  record('构建三件', build.status === 0 && missing.length === 0,
    build.status === 0 ? ('共 ' + names.filter((n) => fs.existsSync(path.join(dirs[0], n))).length + ' 件') : (build.stderr || 'build 失败').trim().split('\n').pop());
  if (build.status === 0 && missing.length === 0) {
    // 3：产物门禁
    const gate = pythonArgs(path.join(ROOT, 'scripts', 'check-artifact.py'), [path.join(dirs[0], names[0]), '--tier', tier]);
    record('产物门禁（' + tier + '）', gate.status === 0, (gate.stdout || '').trim().split('\n').slice(-2).join(' | '));
    // 4：确定性（两次构建逐字节一致）
    let same = true;
    for (const n of names) {
      const a = path.join(dirs[0], n), b = path.join(dirs[1], n);
      if (!fs.existsSync(b) || sha256(a) !== sha256(b)) { same = false; break; }
    }
    record('确定性（两次构建逐字节）', same, same ? '三件 sha256 相等' : '两次构建不一致');
    try {
      const ir = JSON.parse(fs.readFileSync(irPath, 'utf8'));
      artifacts.keys = Array.isArray(ir.keys) ? ir.keys.length : null;
      artifacts.units = Array.isArray(ir.units) ? ir.units.length : null;
      artifacts.styles = Array.isArray(ir.styles) ? ir.styles.length : null;
      artifacts.dur = ir.dur; artifacts.w = ir.w; artifacts.h = ir.h;
      artifacts.bytes = { html: fs.statSync(path.join(dirs[0], names[0])).size };
    } catch (e) { /* 已在校验里 */ }
  }
  for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) {} }
}

const allOk = results.every((r) => r.ok);
if (asJson) {
  process.stdout.write(JSON.stringify({ ok: allOk, ir: irPath, sha256: sha256(irPath), tier, results, artifacts }, null, 2) + '\n');
} else {
  process.stdout.write('Adapter 一致性体检 · ' + irPath + ' · sha256 ' + sha256(irPath).slice(0, 16) + '… · tier ' + tier + '\n');
  for (const r of results) process.stdout.write((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.detail ? '  — ' + r.detail : '') + '\n');
  if (artifacts.keys != null) {
    process.stdout.write('  · 规模: ' + artifacts.units + ' units / ' + artifacts.keys + ' keys / ' + artifacts.styles +
      ' styles · ' + artifacts.w + 'x' + artifacts.h + ' · dur ' + artifacts.dur +
      (artifacts.bytes ? ' · HTML ' + artifacts.bytes.html + ' B' : '') + '\n');
  }
  process.stdout.write(allOk ? '汇总: 通过（' + results.length + '/' + results.length + '）\n' : '汇总: 未通过\n');
}
process.exit(allOk ? 0 : 1);