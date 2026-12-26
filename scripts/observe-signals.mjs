#!/usr/bin/env node
/* evolve-compiler · 采用信号观测（只读，零第三方依赖）
 *
 * 用途：ROADMAP §8.4 止损时钟的观测工具。定期运行，输出结构化快照，
 *       让「有没有第三方真的在用」有据可查，而不是凭印象判断。
 *
 * 用法：node scripts/observe-signals.mjs [--json] [--out <file>]
 *       GITHUB_TOKEN=... 可选（用于精确外部代码引用搜索；不给则跳过该项）
 *
 * 观测项：
 *   - GitHub 仓库互动：stars / forks / open issues / subscribers / watchers
 *   - issue 与 PR 列表（含标题、作者、时间）
 *   - Discussions 列表（标题、upvote、评论数；只能作为辅助信号，作者本人点赞不算外部使用）
 *   - npm dist-tags / 版本列表 / 下载量接口状态（查不到时如实标 unobservable，不记 0）
 *   - 外部代码引用（需 GITHUB_TOKEN，精确短语 "evolve-compiler" 排除自身仓库）
 *
 * 判据边界（ROADMAP §8.4）：npm 下载量不算硬证据；以「有人真的拿它做了东西 /
 * 提了 issue / 用了 Action / 外部代码引用」为准。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const OWNER = 'xyykmkefke';
const REPO = 'evolve-compiler';
const API = 'https://api.github.com';
const TOKEN = process.env.GITHUB_TOKEN || '';
const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const outIdx = argv.indexOf('--out');
const outFile = outIdx >= 0 ? path.resolve(argv[outIdx + 1]) : null;

// 用 curl 复用环境代理（Node 内置 fetch 不读 HTTPS_PROXY）；token 通过 --config - 从 stdin 传，
// 不进入命令行参数（避免出现在进程列表 / 日志）。
function curlJson(method, url, body = null, useToken = true) {
  const cfg = [
    'header = "Accept: application/vnd.github+json"',
    'header = "User-Agent: evolve-compiler-observe"',
  ];
  if (useToken && TOKEN) cfg.push('header = "Authorization: token ' + TOKEN + '"');
  const cmd = ['curl', '-s', '--http1.1', '--retry', '2', '--max-time', '30',
    '--config', '-', '-X', method, '-w', '\n__HTTP__%{http_code}', url];
  if (body !== null) cmd.push('--data-binary', body);
  const r = spawnSync(cmd[0], cmd.slice(1), { input: cfg.join('\n') + '\n', encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (r.error) return { ok: false, error: String(r.error.message || r.error) };
  const raw = r.stdout || '';
  const idx = raw.lastIndexOf('\n__HTTP__');
  const text = idx >= 0 ? raw.slice(0, idx) : raw;
  const code = idx >= 0 ? raw.slice(idx + 9).trim() : '';
  if (!code.startsWith('2')) return { ok: false, error: `HTTP ${code}: ${text.slice(0, 120)}` };
  try { return { ok: true, data: JSON.parse(text) }; }
  catch (e) { return { ok: false, error: 'JSON 解析失败' }; }
}

async function getJson(url, opts = {}) {
  return curlJson('GET', url, null, opts.useToken !== false);
}

async function gql(query, variables) {
  const r = curlJson('POST', 'https://api.github.com/graphql', JSON.stringify({ query, variables }));
  if (!r.ok) return r;
  return r.data.data ? { ok: true, data: r.data.data }
    : { ok: false, error: JSON.stringify(r.data.errors || []).slice(0, 160) };
}

const repoR = await getJson(`${API}/repos/${OWNER}/${REPO}`);
if (!repoR.ok) {
  console.error('读取仓库失败:', repoR.error);
  process.exit(1);
}
const repo = repoR.data;
const [issuesR, discussionsR, npmR, dlR, codeR] = await Promise.all([
  getJson(`${API}/repos/${OWNER}/${REPO}/issues?state=all&per_page=20`),
  TOKEN
    ? gql(`query($o:String!,$n:String!){repository(owner:$o,name:$n){discussions(first:10){nodes{title upvoteCount comments{totalCount} createdAt}}}}`,
          { o: OWNER, n: REPO })
    : Promise.resolve({ ok: false, error: '需要 GITHUB_TOKEN' }),
  getJson('https://registry.npmjs.org/evolve-compiler'),
  getJson('https://api.npmjs.org/downloads/point/2026-12-25:2026-12-26/evolve-compiler'),
  TOKEN
    ? getJson(`${API}/search/code?q=%22evolve-compiler%22+NOT+user:${OWNER}&per_page=10`)
    : Promise.resolve({ ok: false, error: '需要 GITHUB_TOKEN' }),
]);

const issues = issuesR.ok ? issuesR.data : [];
const discussions = discussionsR.ok ? discussionsR.data.repository.discussions.nodes : [];
const npm = npmR.ok ? npmR.data : {};

const snap = {
  observedAt: new Date().toISOString(),
  repo: `${OWNER}/${REPO}`,
  github: {
    stars: repo.stargazers_count,
    forks: repo.forks_count,
    openIssues: repo.open_issues_count,
    subscribers: repo.subscribers_count,
    watchers: repo.watchers_count,
    hasDiscussions: repo.has_discussions,
    issuesAndPRs: issues.map(i => ({ number: i.number, state: i.state, title: i.title, author: i.user?.login, createdAt: i.created_at })),
    discussions: discussions.map(d => ({ title: d.title, upvotes: d.upvoteCount, comments: d.comments.totalCount, createdAt: d.createdAt })),
  },
  npm: {
    latest: npm['dist-tags']?.latest ?? null,
    versions: Object.keys(npm.versions || {}),
    downloads: dlR.ok ? dlR.data : { status: 'unobservable', reason: dlR.error },
  },
  externalCodeRefs: codeR.ok ? {
    total: codeR.data.total_count,
    items: (codeR.data.items || []).map(i => `${i.repository.full_name}/${i.path}`),
  } : { status: 'unobservable', reason: codeR.error },
};

// 硬判据辅助判断（不替代人工核对「是否真的拿它做了东西」）
const externalIssues = issues.filter(i => i.user?.login !== OWNER);
const externalComments = discussions.reduce((a, d) => a + (d.comments?.totalCount || 0), 0);
// GitHub code search 是子串匹配，"evolve-compiler" 会命中 alphaevolve-compiler 等无关词；
// 这里只把 path 中含独立包名（前后非字母）的条目算作待人工核对的真实引用。
const codeRefs = Array.isArray(snap.externalCodeRefs.items) ? snap.externalCodeRefs.items : [];
const plausibleRefs = codeRefs.filter(p => /(?:^|[^a-z])evolve-compiler(?:$|[^a-z])/i.test(p));
snap.signals = {
  externalIssuesOrPRs: externalIssues.length,
  externalDiscussionComments: externalComments,
  externalCodeRefs: typeof snap.externalCodeRefs.total === 'number' ? snap.externalCodeRefs.total : null,
  plausibleExternalCodeRefs: plausibleRefs.length,
  plausibleRefPaths: plausibleRefs,
  externalStars: repo.stargazers_count,
  hasThirdPartyUsageEvidence: externalIssues.length > 0 || externalComments > 0 || repo.stargazers_count > 0 || plausibleRefs.length > 0,
};

const text = [
  `采用信号快照 · ${snap.observedAt} · ${snap.repo}`,
  `  GitHub: ★${snap.github.stars} / forks ${snap.github.forks} / issues ${snap.github.openIssues} / watchers ${snap.github.watchers} / Discussions ${snap.github.hasDiscussions ? '开' : '关'}`,
  `  npm: latest=${snap.npm.latest} / ${snap.npm.versions.length} 版 / 下载量=${dlR.ok ? JSON.stringify(dlR.data) : '不可观测(' + dlR.error + ')'}`,
  `  外部信号: issue/PR=${snap.signals.externalIssuesOrPRs} / 讨论评论=${snap.signals.externalDiscussionComments} / 代码搜索命中=${snap.signals.externalCodeRefs ?? '不可观测'}（独立包名命中=${snap.signals.plausibleExternalCodeRefs}，其余多为 alphaevolve-compiler 等子串误命中）`,
  `  第三方使用证据: ${snap.signals.hasThirdPartyUsageEvidence ? '有（需人工核对）' : '无'}`,
  `  判据边界: npm 下载量不算硬证据；以真实使用/issue/Action 为准（ROADMAP §8.4）`,
].join('\n');

const output = asJson ? JSON.stringify(snap, null, 2) : text;
if (outFile) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, output + '\n', 'utf8');
  console.log('已写入', outFile);
} else {
  console.log(output);
}
