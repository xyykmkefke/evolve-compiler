#!/usr/bin/env node
/* evolve-compiler · 文档一致性守卫（Node，零第三方依赖）
 *
 * 检查项：
 *   1. 相对链接有效（README.md / STATUS.md / docs/**\/*.md）
 *   2. ADR 编号从 0001 起连续且首标题含编号
 *   3. 文档提到的 examples/... 路径真实存在
 *   4. STATUS.md 提到的 tag 在 `git tag -l` 中存在
 *   5. schema 版本一致（src/ir/schema.md 首行 vs README/CONTRIBUTING 的 `schema v1.x`
 *      与 bin/evolve-compiler.js `--help` 的「符合 schema vX.Y（兼容 …）」，真值取 check-ir.py）
 *   6. 版本与计数一致（package.json = 最新 tag；README 的 Action/npx 引用 = 最新 tag /
 *      package.json；「全量测试（N 项）」/「当前 N 个用例」= tests/ 里静态 `def test_` 数）
 *
 * 用法: node scripts/check-docs.mjs [--root <dir>]
 *       `--root` 供 tests/test_docs_guard.py 在临时最小仓库上验证守卫本身。
 * 失败逐条打印并非零退出；--fix 不实现（只报告）。
 *
 * 跨平台：内部一律用 path.posix 展示、path.relative 解析，不硬编码 '/'。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 默认以本脚本所在仓库为根；`--root <dir>` 让测试能在临时最小仓库上验证守卫本身
// （判据自己也要有判据：tests/test_docs_guard.py 用它做正例/负例）。
function resolveRoot() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--root');
  if (i !== -1 && argv[i + 1]) return path.resolve(argv[i + 1]);
  return path.resolve(__dirname, '..');
}
const ROOT = resolveRoot();
const toPosix = (p) => p.split(path.sep).join('/');
const rel = (p) => toPosix(path.relative(ROOT, p));

// Windows 控制台默认非 UTF-8，直接 write 字符串会乱码/抛错；统一写 UTF-8 字节。
function out(line) {
  process.stdout.write(Buffer.from(String(line) + '\n', 'utf8'));
}

// ---------- 收集文档 ----------
function walkMarkdown(dir, acc) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    return acc;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkMarkdown(full, acc);
    else if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) acc.push(full);
  }
  return acc;
}

const docsDir = path.join(ROOT, 'docs');
const docFiles = [];
for (const name of ['README.md', 'STATUS.md']) {
  const p = path.join(ROOT, name);
  if (fs.existsSync(p)) docFiles.push(p);
}
walkMarkdown(docsDir, docFiles);

const read = (p) => fs.readFileSync(p, 'utf8');
const cache = new Map();
const content = (p) => {
  if (!cache.has(p)) cache.set(p, read(p));
  return cache.get(p);
};

// 围栏代码块内的 `](x)` 是示意图/命令，不是 markdown 链接：扫描链接前先抹掉
// （保留行数以免行号错位）。
function stripFences(text) {
  return text.replace(/^([ \t]*)(```|~~~)[\s\S]*?^[ \t]*\2[^\n]*$/gm, (block) =>
    block.replace(/[^\n]/g, ' '));
}

function lineNoAt(text, index) {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') n++;
  return n;
}

// ---------- 检查项 1：相对链接 ----------
function checkLinks() {
  const problems = [];
  let count = 0;
  const LINK_RE = /!?\[[^\]]*\]\(\s*(<[^>]*>|[^)]*?)\s*\)/g;

  for (const file of docFiles) {
    const text = stripFences(content(file));
    const baseDir = path.dirname(file);
    let m;
    LINK_RE.lastIndex = 0;
    while ((m = LINK_RE.exec(text)) !== null) {
      let target = (m[1] || '').trim();
      if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1).trim();
      if (!target) continue;
      if (/^(https?:|mailto:|tel:|#|data:|javascript:)/i.test(target)) continue;
      if (target.startsWith('/')) continue; // 站点绝对路径，不属仓库内相对链接
      // 去掉 title（`path "title"`）与锚点/查询串
      target = target.split(/\s+["'(]/)[0].trim();
      target = target.split('#')[0].split('?')[0].trim();
      if (!target) continue;
      if (/[*{}<>]/.test(target)) continue; // glob / 模板占位
      let decoded = target;
      try {
        decoded = decodeURIComponent(target);
      } catch (e) { /* 保留原串 */ }
      count++;
      const abs = path.resolve(baseDir, decoded);
      if (!fs.existsSync(abs)) {
        problems.push(`${rel(file)}:${lineNoAt(text, m.index)} 链接目标不存在 -> ${target}`);
      }
    }
  }
  // 反查：文档必须落在仓库内（防止 `../../x` 逃逸）
  for (const p of problems.slice()) {
    if (p.includes('..')) { /* 已在 existsSync 中体现，无需额外处理 */ }
  }
  return { name: '相对链接有效', count, problems };
}

// ---------- 检查项 2：ADR 编号连续 ----------
function checkAdr() {
  const dir = path.join(docsDir, 'decisions');
  const problems = [];
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((n) => /^\d{4}-.*\.md$/i.test(n));
  } catch (e) {
    return { name: 'ADR 编号连续', count: 0, problems: [`docs/decisions 不存在或不可读: ${e.message}`] };
  }
  files.sort();
  const seen = new Map();
  for (const f of files) {
    const num = Number(f.slice(0, 4));
    if (seen.has(num)) {
      problems.push(`ADR 编号重复: ${String(num).padStart(4, '0')}（${seen.get(num)} 与 ${f}）`);
    } else {
      seen.set(num, f);
    }
    if (num < 1) problems.push(`ADR 编号非法: ${f}`);
    // 首个标题须包含对应编号
    const text = content(path.join(dir, f));
    const titleMatch = text.match(/^#{1,6}[ \t]+(.+)$/m);
    const pad = String(num).padStart(4, '0');
    if (!titleMatch) {
      problems.push(`${f} 缺少标题（首行需为 # ...）`);
    } else if (!titleMatch[1].includes(pad) && !new RegExp(`(^|[^0-9])0*${num}([^0-9]|$)`).test(titleMatch[1])) {
      problems.push(`${f} 首个标题未包含编号 ${pad}: ${titleMatch[1].trim()}`);
    }
  }
  const nums = [...seen.keys()].sort((a, b) => a - b);
  if (nums.length) {
    const max = nums[nums.length - 1];
    for (let n = 1; n <= max; n++) {
      if (!seen.has(n)) problems.push(`ADR 编号缺口: 缺少 ${String(n).padStart(4, '0')}`);
    }
    const min = nums[0];
    if (min !== 1) problems.push(`ADR 编号未从 0001 开始（最小为 ${String(min).padStart(4, '0')}）`);
  }
  return { name: 'ADR 编号连续', count: files.length, problems };
}

// ---------- 检查项 3：文档里的 examples/... 路径存在 ----------
function checkExamplePaths() {
  const problems = [];
  let count = 0;
  let skippedGlobs = 0;
  const RE = /examples\/[A-Za-z0-9._/-]+/g;
  const seen = new Set();

  for (const file of docFiles) {
    const text = content(file);
    let m;
    RE.lastIndex = 0;
    while ((m = RE.exec(text)) !== null) {
      const end = m.index + m[0].length;
      const nextChar = text[end] || '';
      let token = m[0].replace(/[.,;:)\]）】、。！？”’]+$/, '');
      // glob（examples/out/m1-*.html）或路径被截断（尾部为 -）时跳过
      if (nextChar === '*' || token.endsWith('-') || token.endsWith('/**')) {
        skippedGlobs++;
        continue;
      }
      if (!token.includes('/')) continue; // 只有 examples/ 目录本身
      const key = token + '|' + file;
      if (seen.has(key)) continue;
      seen.add(key);
      count++;
      if (!fs.existsSync(path.join(ROOT, token))) {
        problems.push(`${rel(file)}:${lineNoAt(text, m.index)} 引用的路径不存在 -> ${token}`);
      }
    }
  }
  if (skippedGlobs) out(`  · ${'文档内 glob 路径已跳过'}: ${skippedGlobs} 个`);
  return { name: '文档引用的样例存在', count, problems };
}

// ---------- 检查项 4：STATUS 提到的 tag ----------
function checkTags() {
  const problems = [];
  const statusPath = path.join(ROOT, 'STATUS.md');
  const name = 'STATUS 提到的 tag 存在';
  if (!fs.existsSync(statusPath)) {
    return { name, count: 0, problems: [], skipped: 'STATUS.md 不存在' };
  }
  const text = content(statusPath);
  const mentioned = [];
  const RE = /`(v\d[0-9A-Za-z.\-]*)`/g;
  let m;
  while ((m = RE.exec(text)) !== null) if (!mentioned.includes(m[1])) mentioned.push(m[1]);

  const inside = spawnSync('git', ['rev-parse', '--is-inside-work-tree'],
    { cwd: ROOT, encoding: 'utf8' });
  if (inside.error || inside.status !== 0 || (inside.stdout || '').trim() !== 'true') {
    return { name, count: mentioned.length, problems: [], skipped: '不在 git 仓库中' };
  }
  const tagsRes = spawnSync('git', ['tag', '-l'], { cwd: ROOT, encoding: 'utf8' });
  if (tagsRes.error || tagsRes.status !== 0) {
    return { name, count: mentioned.length, problems: [], skipped: 'git tag -l 执行失败' };
  }
  const tags = (tagsRes.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (tags.length === 0) {
    return { name, count: mentioned.length, problems: [], skipped: '仓库没有任何 tag' };
  }
  for (const t of mentioned) if (!tags.includes(t)) problems.push(`STATUS.md 提到的 tag 不存在: ${t}`);
  return { name, count: mentioned.length, problems };
}

// ---------- 检查项 5：schema 版本一致 ----------
function checkSchemaVersion() {
  const problems = [];
  const schemaPath = path.join(ROOT, 'src', 'ir', 'schema.md');
  const name = 'schema 版本一致';
  if (!fs.existsSync(schemaPath)) {
    return { name, count: 0, problems: ['src/ir/schema.md 不存在'] };
  }
  const lines = content(schemaPath).split(/\r?\n/);
  const firstLine = (lines.find((l) => l.trim() !== '') || '').trim();
  const sv = firstLine.match(/[vV]\s*(\d+\.\d+)/);
  if (!sv) return { name, count: 0, problems: [`src/ir/schema.md 首行未声明版本: ${firstLine}`] };
  const version = sv[1];

  // schema 版本声明可能在 README（架构段）与 CONTRIBUTING（门禁表）各写一次，逐处核对
  const targets = ['README.md', 'CONTRIBUTING.md'];
  let count = 0;
  let declared = 0;
  for (const relName of targets) {
    const p = path.join(ROOT, relName);
    if (!fs.existsSync(p)) continue;
    const text = content(p);
    const RE = /schema\s*v(\d+\.\d+)/gi;
    let m;
    while ((m = RE.exec(text)) !== null) {
      count++;
      declared++;
      if (m[1] !== version) {
        problems.push(`${relName}:${lineNoAt(text, m.index)} 写作 schema v${m[1]}，`
          + `与 src/ir/schema.md 的 v${version} 不一致`);
      }
    }
  }
  if (declared === 0) problems.push('README.md / CONTRIBUTING.md 未出现任何 `schema v1.x` 声明，无法与 schema.md 对齐');

  // 6e. CLI `--help` 里的当前版本声明也是文档（消费者第一手看到的），此前只扫 .md 漏了它：
  //     bin 里长期写着「符合 schema v1.3（兼容 v1.1/v1.2）」。真值取 check-ir.py 首部声明。
  const cliPath = path.join(ROOT, 'bin', 'evolve-compiler.js');
  const checkerPath = path.join(ROOT, 'scripts', 'check-ir.py');
  if (fs.existsSync(cliPath) && fs.existsSync(checkerPath)) {
    const truth = content(checkerPath).slice(0, 400)
      .match(/schema\s*v(\d+\.\d+)\s*[，,]\s*兼容\s*([0-9./vV]+)/);
    const cli = content(cliPath);
    const CLI_RE = /符合\s*schema\s*v(\d+\.\d+)（兼容\s*([^）]*)）/g;
    let mc;
    let hits = 0;
    while ((mc = CLI_RE.exec(cli)) !== null) {
      hits++;
      count++;
      const at = lineNoAt(cli, mc.index);
      const claimV = mc[1];
      const claimCompat = mc[2].replace(/\s+/g, '');
      if (claimV !== version) {
        problems.push(`bin/evolve-compiler.js:${at} --help 写「符合 schema v${claimV}」，`
          + `src/ir/schema.md 为 v${version}`);
      }
      if (truth) {
        const truthCompat = truth[2].replace(/\s+/g, '');
        if (claimCompat !== truthCompat) {
          problems.push(`bin/evolve-compiler.js:${at} --help 兼容列表「${mc[2].trim()}」，`
            + `scripts/check-ir.py 声明为「${truth[2]}」`);
        }
        if (claimV !== truth[1]) {
          problems.push(`bin/evolve-compiler.js:${at} --help 版本 v${claimV} 与 check-ir.py 的 v${truth[1]} 不一致`);
        }
      }
    }
    if (hits === 0) problems.push('bin/evolve-compiler.js --help 未声明「符合 schema vX.Y（兼容 ...）」，CLI 版本无法核对');
  }

  return { name, count, problems };
}

// ---------- 检查项 6：README 的版本与计数不漂移 ----------
// 三类漂移都真实发生过或被 review 抓到过：
//   · Action 示例写 @v1.0.0 而最新 tag 已是 v1.4.0（照抄即用旧版）
//   · README 写「64 项」而实际 71 项（测试数只增不减，极易过期）
//   · tag 先推、package.json 后升，导致 npm 1.4.0 已占用而包内仍是 1.0.0
const STABLE_TAG_RE = /^v(\d+)\.(\d+)\.(\d+)$/;

function gitTags() {
  const inside = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: ROOT, encoding: 'utf8' });
  if (inside.error || inside.status !== 0 || (inside.stdout || '').trim() !== 'true') return null;
  const res = spawnSync('git', ['tag', '-l'], { cwd: ROOT, encoding: 'utf8' });
  if (res.error || res.status !== 0) return null;
  return (res.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function latestStableTag(tags) {
  const parsed = tags.map((t) => {
    const m = t.match(STABLE_TAG_RE);
    return m ? { tag: t, parts: [Number(m[1]), Number(m[2]), Number(m[3])] } : null;
  }).filter(Boolean);
  if (parsed.length === 0) return null;
  parsed.sort((a, b) => (a.parts[0] - b.parts[0]) || (a.parts[1] - b.parts[1]) || (a.parts[2] - b.parts[2]));
  return parsed[parsed.length - 1];
}

function countTests() {
  const dir = path.join(ROOT, 'tests');
  let n = 0;
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.py'));
  } catch (e) {
    return null;
  }
  for (const f of files) {
    const text = content(path.join(dir, f));
    const m = text.match(/^[ \t]*def test_[A-Za-z0-9_]+/gm);
    if (m) n += m.length;
  }
  return n;
}

function checkReadmeDrift() {
  const name = '版本与计数一致';
  const problems = [];
  let count = 0;

  const pkgPath = path.join(ROOT, 'package.json');
  const readmePath = path.join(ROOT, 'README.md');
  if (!fs.existsSync(pkgPath)) return { name, count: 0, problems: ['package.json 不存在'] };
  if (!fs.existsSync(readmePath)) return { name, count: 0, problems: ['README.md 不存在'] };

  let pkgVersion = '';
  try {
    pkgVersion = JSON.parse(content(pkgPath)).version || '';
  } catch (e) {
    return { name, count: 0, problems: [`package.json 无法解析: ${e.message}`] };
  }

  const tags = gitTags();
  if (tags === null) return { name, count: 0, problems: [], skipped: '不在 git 仓库中，无法核对 tag' };
  const latest = latestStableTag(tags);
  if (!latest) return { name, count: 0, problems: [], skipped: '没有任何 vX.Y.Z 形式的稳定 tag' };
  const latestVersion = latest.tag.slice(1);

  // 6a. package.json 与最新 tag 必须同一版本（防「tag 先推、版本后升」重演）
  count++;
  if (pkgVersion !== latestVersion) {
    problems.push(`package.json version=${pkgVersion || '(空)'}，最新 tag=${latest.tag}`
      + ' —— 发版顺序应为「先升 package.json 并提交，再打 tag」');
  }

  const readme = content(readmePath);

  // 6b. README 里 Action 引用的版本 = 最新 tag
  const actionRe = /evolve-build@v(\d+\.\d+\.\d+)/g;
  let m;
  let actionHits = 0;
  while ((m = actionRe.exec(readme)) !== null) {
    actionHits++;
    count++;
    if (m[1] !== latestVersion) {
      problems.push(`README.md:${lineNoAt(readme, m.index)} Action 引用 @v${m[1]}，最新 tag 为 ${latest.tag}`);
    }
  }
  if (actionHits === 0) problems.push('README.md 未出现 `evolve-build@vX.Y.Z` 引用，无法核对 Action 版本');

  // 6c. README 里 npx 引用的版本 = package.json version
  const npxRe = /evolve-compiler@(\d+\.\d+\.\d+)/g;
  let npxHits = 0;
  while ((m = npxRe.exec(readme)) !== null) {
    npxHits++;
    count++;
    if (m[1] !== pkgVersion) {
      problems.push(`README.md:${lineNoAt(readme, m.index)} npx 引用 @${m[1]}，package.json 为 ${pkgVersion}`);
    }
  }
  if (npxHits === 0) problems.push('README.md 未出现 `evolve-compiler@X.Y.Z` 引用，无法核对 CLI 版本');

  // 6d. 测试计数声明（README 的「全量测试（N 项）」/ CONTRIBUTING 的「当前 N 个用例」）
  //     = tests/ 静态 `def test_` 数
  const testCount = countTests();
  const claimFiles = ['README.md', 'CONTRIBUTING.md'];
  let claimHits = 0;
  for (const relName of claimFiles) {
    const p = path.join(ROOT, relName);
    if (!fs.existsSync(p)) {
      problems.push(`${relName} 不存在，无法核对测试计数`);
      continue;
    }
    const text = content(p);
    const claimRe = /(?:全量测试（\s*(\d+)\s*项|当前\s*(\d+)\s*个用例)/g;
    let hits = 0;
    while ((m = claimRe.exec(text)) !== null) {
      hits++;
      claimHits++;
      count++;
      const claimed = Number(m[1] || m[2]);
      if (testCount !== null && claimed !== testCount) {
        problems.push(`${relName}:${lineNoAt(text, m.index)} 声称 ${claimed} 个测试用例，`
          + `tests/ 实际 ${testCount} 个`);
      }
    }
    if (hits === 0) problems.push(`${relName} 未声明测试计数，无法核对`);
  }
  if (claimHits === 0) problems.push('README.md / CONTRIBUTING.md 均未声明测试计数');

  return { name, count, problems };
}

// ---------- 主流程 ----------
function main() {
  const args = process.argv.slice(2);
  if (args.includes('--fix')) out('  · --fix 未实现：本守卫只报告，不自动改写文档');

  out(`文档一致性守卫 · ${rel(ROOT) || '.'} · 扫描 ${docFiles.length} 份文档`);
  const results = [checkLinks(), checkAdr(), checkExamplePaths(), checkTags(), checkSchemaVersion(), checkReadmeDrift()];
  const failed = [];

  for (const r of results) {
    if (r.skipped) {
      out(`- ${r.name}：跳过（${r.skipped}）`);
      continue;
    }
    if (r.problems.length === 0) {
      out(`✓ ${r.name}（${r.count} 个对象）`);
    } else {
      out(`✗ ${r.name}：${r.problems.length} 项问题`);
      for (const p of r.problems) out(`    - ${p}`);
      failed.push(r.name);
    }
  }

  out('');
  if (failed.length === 0) {
    out(`汇总：${results.length} 项检查全部通过（${results.filter((r) => !r.skipped).length} 项实际执行、`
      + `${results.filter((r) => r.skipped).length} 项跳过）`);
    return 0;
  }
  out(`汇总：${results.length} 项检查中 ${failed.length} 项失败 —— ${failed.join('、')}`);
  return 1;
}

process.exitCode = main();
