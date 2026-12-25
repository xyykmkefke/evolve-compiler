# Adapter 入门：20 行 hello-world（从「前后两份清单」到一份 IR）

> 目标读者：想给自己的数据写一个 Adapter 的人。读完后你会知道 Adapter 的最小结构，
> 以及怎么用 `scripts/adapter-conformance.mjs` 一次验证自己产出的 IR 合规。
> 契约原文：[docs/adapter-contract.md](adapter-contract.md) · schema：[src/ir/schema.md](../src/ir/schema.md)

## 1. 输入与输出

- **输入**：任意「前后两份状态」，这里用最泛的例子：`{ "before": ["alpha","beta","gamma"], "after": ["alpha","delta","gamma"] }`
- **输出**：一份符合 schema v1.4 的 IR（JSON）——衍生的 UI 每一步都由 IR 的关键帧描述
- **边界**（不改的规矩）：Adapter 在内容仓库；**core 不认识你的数据**；本仓库不内置领域代码

## 2. 一个最小 Adapter

把下面这段存成 `hello-adapter.js`（`EVOLVE_KIT` 指向本仓库的 `src/adapter/kit.js`，或直接 `require('evolve-compiler/src/adapter/kit.js')`）：

```js
// hello-adapter.js —— 把「前后两份行清单」编译成一份 IR（通用、无领域代码）
const fs = require('fs');
const kit = require(process.env.EVOLVE_KIT);   // 仓库内: './src/adapter/kit.js'

const { before, after } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const map  = kit.stableKeys(before, after, (s) => s);          // 同一字符串 → 同一个 key
const at   = kit.gridLayout({ x: 24, y: 56, colWidth: 180, rowHeight: 26 });
const plan = kit.stepPlan({ steps: [{ hold: 700 }, { transition: 500, hold: 900 }] });
const E = plan.steps[1].enter, S = plan.steps[1].settle;       // 过渡开始 / 状态就位

const styles = [{ id: 'it', fill: '#e6e6e6', fontFamily: 'monospace', fontSize: 14 }];
const ease = [{ id: 'lin', type: 'linear' }];
const units = [], keys = [];

before.forEach((s, i) => {
  const p = at(i, 0), id = map.beforeKeys[i];
  units.push({ id, kind: 'text' });
  keys.push({ id, t: 0, x: p.x, y: p.y, a: 1, st: 'it', text: s, e: 'lin' });
  if (!map.retained.includes(id)) keys.push({ id, t: S, a: 0 });   // 被删掉 → 淡出
});
after.forEach((s, j) => {
  const p = at(j, 0), id = map.keys[j];
  if (map.retained.includes(id)) keys.push({ id, t: S, x: p.x, y: p.y });   // 保留 → 移到新位置
  else {
    units.push({ id, kind: 'text' });                                       // 新增 → 从 0 淡入
    keys.push({ id, t: E, x: p.x, y: p.y, a: 0, st: 'it', text: s, e: 'lin' });
    keys.push({ id, t: S, a: 1 });
  }
});

fs.writeFileSync('hello.ir.json', JSON.stringify(
  { v: 1, w: 480, h: 200, fps: 30, dur: plan.dur, ease, styles, units, keys }, null, 2));
```

它用了 SDK 的 3 个原语：`stableKeys`（稳定身份：同一字符串 → 同一 key + 新增项确定性分配）、
`gridLayout`（固定度量的等宽网格：`(i, 0) ⇒ {x, y}`，不读字体/DOM）、`stepPlan`（「步」的时间记账：
`enter` 过渡开始 / `settle` 状态就位 / `end` 停留结束）。

## 3. 跑起来

```bash
# 样例输入
cat > hello.json <<'EOF'
{ "before": ["alpha", "beta", "gamma"], "after": ["alpha", "delta", "gamma"] }
EOF

EVOLVE_KIT=./src/adapter/kit.js node hello-adapter.js hello.json     # → hello.ir.json (4 units / 8 keys / dur 2100)
python scripts/check-ir.py hello.ir.json                              # 校验（门禁 1）
node scripts/build.js hello.ir.json out --animated-svg                # → out/hello.ir.html + svg + anim.svg
```

看这 3 步发生了什么：`alpha` 留在原位不动，`beta` 淡出，`gamma` 从下标 2 移到下标 1（同 id 的 key 在 `S` 时刻给新 `x/y`），
`delta` 在下标 1 从 `a:0` 淡入到 `a:1`。

## 4. 一次验证：`scripts/adapter-conformance.mjs`

```bash
node scripts/adapter-conformance.mjs hello.ir.json          # 5 项：校验 / 幂等 / 构建三件 / 产物门禁 / 确定性
node scripts/adapter-conformance.mjs hello.ir.json --tier stress --json
```

实测结果（上面那段 hello-world）：

```
✓ IR 校验 · ✓ 校验幂等 · ✓ 构建三件 · ✓ 产物门禁（toy，raw 22259 / gzip 7905 ≤ 30720 / 9216）· ✓ 确定性
· 规模: 4 units / 8 keys / 1 styles · 480x200 · dur 2100
汇总: 通过（5/5）
```

## 5. 下一步（你自己的 Adapter 要做的几件事）

1. **布局**：把领域数据映射到 px 坐标 —— 用 `gridLayout` 或你自己的纯函数（不读字体/时间/随机）
2. **稳定身份**：`stableKeys(before, after, keyOf)`；改名的行用显式 key（不要用内容当 key，否则「改过字的行」会被当成删一行+加一行）
3. **变化语义**：位移（`x/y`）、出现/消失（`a`）、聚焦（`focus`）、变色（`fill/stroke`）、换状态（`st`）、换字（`text`）
4. **一变多 / 多合一**：用 `handover({parentId, childIds, t, dur, parentPos, childPos, ...})`（ADR-0004）
5. **时间记账**：`stepPlan({steps, hold, transition})`；不要手算累加
6. **写前校验**：`check-ir.py` 失败就不要写（`build.js` 也会先校验）
7. **提交语料**：见 [docs/adapter-submit.md](adapter-submit.md)

## 6. 不要做什么

- 不要改 core / 绕过 `check-ir.py`；不要往 IR 里塞未知字段（`check-ir.py` 会拒）
- 不要在 Adapter 里做「自动布局引擎 / 文本换行」这类该由领域决定的事——写进 IR 就是你的决定
- 不要把领域数据放进本仓库（本仓库只有契约与通用原语；外部语料只进 `tests/fixtures/external/`）