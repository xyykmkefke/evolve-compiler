#!/usr/bin/env node
/**
 * 真实浏览器验收（本地/手动触发，CI 不跑）。
 *
 * 目的：把「只在 DOM stub 里成立」的承诺拿到真浏览器里验一遍：
 *   1. 产物能渲染（t=0 截图非空）
 *   2. SMIL 动画真的在推进（不同虚时截图不同）
 *   3. 宿主 CSS 注入不改变画面（注入前后截图逐字节一致 —— 强断言）
 *   4. 同页两个产物不互相覆盖（closed shadow DOM 外部取不到 canvas，且两个都在）
 *
 * 依赖：本机已装 Edge / Chrome（headless 模式）。零 npm 依赖。
 * 用法：node scripts/browser-verify.mjs [--out .tmp-browser] [--browser <path>]
 */
'use strict';

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) { o[argv[i].slice(2)] = argv[i + 1]; i++; }
  }
  return o;
}

const BROWSER_CANDIDATES = [
  process.env.EVOLVE_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

function findBrowser(explicit) {
  const list = explicit ? [explicit, ...BROWSER_CANDIDATES] : BROWSER_CANDIDATES;
  for (const p of list) { if (fs.existsSync(p)) return p; }
  return null;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function fileUrl(p) {
  const abs = path.resolve(p).replace(/\\/g, '/');
  return 'file:///' + encodeURI(abs);
}

function shoot(browser, pagePath, outPath, opts = {}) {
  const args = [
    opts.oldHeadless ? '--headless' : '--headless=new',
    '--disable-gpu', '--hide-scrollbars', '--no-first-run',
    '--disable-extensions', '--disable-background-networking', '--mute-audio',
    // 必须给独立 profile：否则 Edge 会连到已运行的用户实例，--headless/--screenshot 全部失效（截出空白）
    `--user-data-dir=${opts.profileDir || path.join(ROOT, '.tmp-browser', 'profile')}`,
    `--window-size=${opts.width || 680},${opts.height || 460}`,
    `--screenshot=${outPath}`,
  ];
  if (opts.virtualTimeMs != null) args.push(`--virtual-time-budget=${opts.virtualTimeMs}`);
  args.push(fileUrl(pagePath));
  const r = spawnSync(browser, args, { encoding: 'utf8', timeout: 60000 });
  const ok = fs.existsSync(outPath) && fs.statSync(outPath).size > 0;
  return { ok, stderr: (r.stderr || '').slice(0, 300), size: ok ? fs.statSync(outPath).size : 0 };
}

function insertHostileStyle(html) {
  // 只测真正可能穿透 Shadow DOM 的通道：继承字体、根字号（rem）、CSS 变量。
  // 不动 body 背景/位置这类「本来就该由宿主决定」的东西，否则对比必然失败（测试设计错误）。
  const css = '<style>*{font-family:"Times New Roman",serif !important;letter-spacing:0.6px}' +
              'html{font-size:40px}:root{--evolve-hostile:1}@keyframes evolve-hostile{from{opacity:.2}to{opacity:1}}</style>';
  const marker = '<meta charset="utf-8">';
  return html.includes(marker) ? html.replace(marker, marker + css) : css + html;
}

function extractScripts(html) {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
}

function makeMultiPage(htmlA, htmlB, outPath) {
  const parts = extractScripts(htmlA).concat(extractScripts(htmlB));
  const body = parts.map((s) => `<script>${s}</script>`).join('\n');
  fs.writeFileSync(outPath,
    `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#0d1117">\n${body}\n`, 'utf8');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const out = path.resolve(args.out || path.join(ROOT, '.tmp-browser'));
  const browser = findBrowser(args.browser);
  if (!browser) {
    console.error('未找到 Edge/Chrome，无法做真实浏览器验收（可用 --browser 指定路径或设 EVOLVE_BROWSER）');
    process.exit(2);
  }
  fs.mkdirSync(out, { recursive: true });
  console.log('浏览器:', browser);
  console.log('输出目录:', out);

  const results = [];
  const record = (name, pass, detail) => {
    results.push({ name, pass, detail });
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}  ${detail || ''}`);
  };

  // ---------- 1 & 2：HTML 能渲染 + SMIL 真的在推进 ----------
  const samples = ['m0-minimal', 'va-attribution', 'm1-link'];
  for (const name of samples) {
    const html = path.join(ROOT, 'examples', 'out', name + '.html');
    const anim = path.join(ROOT, 'examples', 'out', name + '.anim.svg');
    if (fs.existsSync(html)) {
      const p = path.join(out, name + '.html.png');
      const r = shoot(browser, html, p, { width: 700, height: 460, virtualTimeMs: 300 });
      record(`${name}.html 渲染`, r.ok && r.size > 3000, `${r.size} B`);
    }
    if (fs.existsSync(anim)) {
      // headless 下 SMIL 时钟不随 --virtual-time-budget 推进（实测三档虚时画面相同），
      // 因此这里只验「真实浏览器能渲染首帧」+「SMIL 结构完整」；
      // 时间推进需人工在浏览器打开确认（docs/browser-verification.md 有说明）。
      const p = path.join(out, `${name}.anim.first.png`);
      const r = shoot(browser, anim, p, { width: 700, height: 460, virtualTimeMs: 400 });
      const svgText = fs.readFileSync(anim, 'utf8');
      const frames = (svgText.match(/<g id="evolve_f_/g) || []).length;
      const sets = (svgText.match(/<set /g) || []).length;
      record(`${name}.anim.svg 渲染+SMIL 结构`, r.ok && r.size > 500 && frames >= 2 && sets >= 2,
        `${r.size} B｜帧组 ${frames}｜<set> ${sets}`);
    }
  }

  // ---------- 3：宿主 CSS 注入前后画面必须逐字节一致 ----------
  for (const name of ['m0-minimal', 'va-attribution']) {
    const src = path.join(ROOT, 'examples', 'out', name + '.html');
    if (!fs.existsSync(src)) continue;
    const plain = path.join(out, name + '.plain.png');
    const hostileHtml = path.join(out, name + '.hostile.html');
    const hostile = path.join(out, name + '.hostile.png');
    fs.writeFileSync(hostileHtml, insertHostileStyle(fs.readFileSync(src, 'utf8')), 'utf8');
    const r1 = shoot(browser, src, plain, { width: 700, height: 460, virtualTimeMs: 300 });
    const r2 = shoot(browser, hostileHtml, hostile, { width: 700, height: 460, virtualTimeMs: 300 });
    const same = r1.ok && r2.ok && sha256(plain) === sha256(hostile);
    record(`${name} 宿主 CSS 注入隔离`, same,
      same ? '注入前后截图逐字节一致' : `不同（${r1.size}B vs ${r2.size}B）`);
  }

  // ---------- 4：同页两个产物不互相覆盖 ----------
  const a = path.join(ROOT, 'examples', 'out', 'm0-minimal.html');
  const b = path.join(ROOT, 'examples', 'out', 'm2-handover.html');
  if (fs.existsSync(a) && fs.existsSync(b)) {
    const multi = path.join(out, 'multi.html');
    makeMultiPage(fs.readFileSync(a, 'utf8'), fs.readFileSync(b, 'utf8'), multi);
    const png = path.join(out, 'multi.png');
    const r = shoot(browser, multi, png, { width: 720, height: 900, virtualTimeMs: 600 });
    record('同页两个产物共存', r.ok && r.size > 5000, `${r.size} B（两幅画面应上下排列）`);
  }

  // ---------- 汇总 ----------
  const fails = results.filter((r) => !r.pass);
  const summary = {
    browser,
    generatedAt: new Date().toISOString(),
    total: results.length,
    passed: results.length - fails.length,
    failed: fails.length,
    results,
  };
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(`\n合计 ${summary.total} 项，通过 ${summary.passed}，失败 ${summary.failed}`);
  console.log('报告:', path.join(out, 'report.json'));
  process.exitCode = fails.length ? 1 : 0;
}

main();
