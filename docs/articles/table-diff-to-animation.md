# 把一份表格 diff 编译成 30 KB 单文件动画

> 这篇文章是 [docs/adapter-table.md](../adapter-table.md) 的「读者视角」版：不讲架构，只讲一个具体问题怎么被解决。
> 适用：你手里有「改动前 / 改动后」两份表格（CSV），想给同事看「到底改了什么」。

## 起点：diff 是文本，过程不是

表格 diff 的常规形态是一段文本：`- 1001,Alice,120,paid` / `+ 1001,Alice,135,paid`。信息都对，
但它只能告诉你「结果」，不告诉你**变化的过程**：哪一格变了、哪一行走了、哪一行是新来的、其余有没有退后。

## 做法：把「变化过程」写成关键帧

表格式 diff 有三类事件：**改了一格、删了一行、加了一行**。映射到 IR 的三种写法的组合：

| 事件 | IR 写法 |
| --- | --- |
| 改了一格 | 同一个 `id` 的 `text` 在 `t2` 换新值（`hold` 语义：离散步进）；焦点 `focus` 挪到这一格 |
| 删了一行 | 这一行所有单元的 `a: 1 → 0` |
| 加了一行 | 这一行所有单元的 `a: 0 → 1`，初始位置在新行上 |
| 其余行 | `focus: false` → `opacity` 自动压到 0.35（`DIM_FACTOR`） |

加上 v1.3 的 `rect` 宽高（`w`/`h`），表头 / 行底色 / 斑马纹就是 `rect` + `style` 的事；
格子文字是 `text`。**整张表就是几十个单元 + 几十个关键帧的 JSON。**

## 落地：三个数字

`examples/table-regression.json`（真实订单表的回归样例，33 units / 75 keys / 11 styles）：

```bash
npx evolve-compiler@1.4.4 check examples/table-regression.json
npx evolve-compiler@1.4.4 build examples/table-regression.json out --animated-svg
# -> out/table-regression.html  29676 B raw / 9069 B gzip（toy 预算 30720 / 9216）
```

- **30 KB**（gzip 9 KB）——一个 `git clone` 都不用的单文件，直接塞进 PR 评论 / wiki / README 都行
- **0 个依赖**——产物是「三个 `<script>` 块 + 内联 IR」，closed Shadow DOM 隔离（宿主 CSS 打不进来）
- **可交互**——拖时间轴 / Play / Step，停在任何一刻；也可另出静态 SVG 与 SMIL 动画 SVG

## 怎么让它变成你的表

1. 看 `docs/adapter-table.md` 的映射规则（一个 40 行的 Adapter：CSV → diff → IR）
2. 自己写 Adapter 时用 `src/adapter/kit.js` 的 `stableKeys`（行身份）、`gridLayout`（列坐标）、`stepPlan`（步的时间记账）
3. 写完一份 IR 后：`node scripts/adapter-conformance.mjs your.ir.json` 一次过 5 项体检（校验 / 幂等 / 构建 / 门禁 / 确定性）
4. 不想自己写布局？从最小模板开始：`npx evolve-compiler@1.4.4 init` 会写一份 4 key 的 `my-first.json`，把它改成你的表

## 边界（诚实）

- 没有自动换行 / 自动布局：列宽行高要你自己给（`gridLayout` 就是干这个的）
- 没有图像单元：只能画 `text` / `rect` / `link` —— 「截图 + 标注层」要等有真实需求再写 ADR
- 体积有硬帽：超过 toy 预算（raw 30 KB / gzip 9 KB）就不合规；大表要么拆、要么改用 stress 档

## 相关

- 规则与映射：[docs/adapter-table.md](../adapter-table.md)
- 语言无关的入门：[docs/adapter-hello-world.md](../adapter-hello-world.md)
- 样例索引：[examples/out/index.html](../../examples/out/index.html)（`table-regression.html` 在列表里）