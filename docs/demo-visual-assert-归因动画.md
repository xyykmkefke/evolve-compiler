# Demo：把「归因过程」编译成动画

> 日期：2026-12-24 · 产物：`examples/out/va-attribution.html`（单文件互动）、`va-attribution.anim.svg`（SMIL 动画）、`va-attribution.svg`（t=0 静态帧）
> IR：`examples/va-attribution.json` · schema v1.2

## 为什么做这个 demo

`visual-assert` 的卖点是「差异先归因，再判错」——同一片像素差异，是抗锯齿？字体渲染？布局漂移？还是真错？**这个"逐步归因"的过程本身就是一段演进**，正是本编译器要演的东西。

此前 `docs/research/M2-外部Adapter接入.md` 演示的是「表格前后状态」的演进；这里演示第二类输入：**分类归属随时间落定的过程**。

## 数据来源（真实报告，非编造）

- 工具：`visual-assert` v1.0.0-rc.1（判据冻结口径）
- 输入：其语料 `corpus/font-011` 的一对渲染图
- 报告 sha256：`bcab37e95a4a6d58e563b8680d4239984bbf7ac86422f0c1b0bd4737139fbe43`
- 报告结论：判定 `pass`，primary `aa`；9 个差异区域 = aa 7 区 / 843 px、font 1 区 / 410 px、drift 1 区 / 3 px；`real = 0`

原始 bbox（报告原文，0 基）：

| 类别 | 像素 | bbox `[x,y,w,h]` |
| --- | ---: | --- |
| aa | 782 | `[75, 60, 74, 20]` |
| font | 410 | `[148, 60, 28, 20]` |
| aa | 25 | `[89, 67, 5, 10]` |
| aa | 11 | `[150, 60, 5, 3]` |
| aa | 9 | `[84, 60, 5, 2]` |
| aa | 8 | `[89, 64, 4, 2]` |
| aa | 4 | `[84, 64, 2, 2]` |
| aa | 4 | `[84, 67, 2, 2]` |
| drift | 3 | `[145, 61, 3, 1]` |

## 映射规则

| 报告字段 | IR 表达 |
| --- | --- |
| `size [640,400]` | 画布 `640×380`；区域 bbox 以 `(minX,minY)` 为原点 **×4 放大** 并平移 `(+40, +96)`，否则 9 个区域全挤在 100×20 px 内不可见 |
| 每个区域 | 一个 `rect`，`w`/`h` 取映射后的 bbox 尺寸（schema v1.3 的 Key 级 `w`/`h`），半透明填充（alpha 0.5）+ 1.5px 描边；再乘 focus 压暗（0.35），压暗时仍可辨 |
| `class` | `st` 离散切换：先灰色 `pending`，到该类的归因阶段切成本类色（配色与 visual-assert 热力图一致：aa `#bf5af2`、font `#0a84ff`、drift `#30d158`） |
| `pixels` / `regions` | 每类一个标签 `aa 843px / 7区`，在类归因开始时淡入 |
| 阶段推进 | 统计文本用 `hold` 离散切换：`aa 0 font 0 drift 0` → `aa 843 …` → `aa 843 font 410 …` → 全量 |
| 当前类别 | 该类区域 `focus=true`，其余 `focus=false`（core 统一压暗到 0.35）；结论阶段全部转为非焦点，突出结论文本 |
| `verdict.action` | 结论文本 `verdict: pass · 全部归入可吸收类`，最后 600 ms 淡入 |

时间轴（`dur=3200 ms`，`fps=30`）：`0–300` 标题 → `300–900` 九个区域以灰出现 → `900–1500` aa 点亮 → `1500–2100` font → `2100–2600` drift → `2600–3200` 结论。

## 实测

| 项 | 值 |
| --- | --- |
| IR | 15 units / 55 keys / 11 styles（< 100 keys，导出层不启用 bundle，直内原始 IR） |
| 单文件 HTML | 25421 B / gzip **8029 B**（toy 档预算 30720 / 9216，余量 1187 B） |
| t=0 静态 SVG | 152 B |
| SMIL 动画 SVG | 97 帧 / 176 KB / gzip **3281 B** |
| 门禁 | `check-ir.py`、`build.js`（写前校验）、`check-artifact.py --tier toy` 全部通过；CI 已纳入 |

终态帧核对（直接读 SVG）：文本为 `aa 843px / 7区`、`font 410px / 1区`、`drift 3px / 1区`、`aa 843  font 410  drift 3`、`verdict: pass · 全部归入可吸收类`；颜色集合 `{#bf5af2, #0a84ff, #30d158, #8b949e, #c9d1d9}`，与 heatmap 配色一致。

## 这个 demo 暴露的能力缺口

1. ~~`rect` 只能画 `8*s` 的方形~~ —— **已由 schema v1.3 修复**（ADR-0007：Key 级可选 `w`/`h`，可插值），本 demo 已升级为精确框：单元数 21→15、key 数 79→55，视觉从「四角近似」变成真实范围。
2. **没有图像单元**，无法把原图作为背景，只能靠几何示意。
3. 标签做不到「跟随某区域移动」而不重复声明坐标（当前是静态文本，坐标写死在 Key 里）。

## v1.3 升级记录（2026-12-25）

初版受限于 `8*s` 固定尺寸，用四角标记近似区域。ADR-0007（v1.3）给 `rect` 加了可插值的 `w`/`h` 后，demo 改用精确 bbox：

| | 初版（v1.2） | 升级后（v1.3） |
| --- | --- | --- |
| 区域表达 | 15 个 12px 角标记 | 9 个真实矩形（半透明 + 描边） |
| units / keys | 21 / 79 | **15 / 55** |
| HTML gzip | 7642 B | 8029 B（样式多 8 条 box 定义，代码增量为主） |

## 复现

生成脚本是一次性的、**未入库**（本仓库零领域代码，也不放 Adapter）。复现步骤：

1. 在 visual-assert 仓库跑 `node src/cli.mjs diff --pair corpus/font-011 --json report.json`
2. 按上表「映射规则」把 `regions` 与 `classes` 转为 IR（坐标 ×4 放大并平移；`st` 按阶段切换；文本用 `hold`）
3. `python scripts/check-ir.py examples/va-attribution.json`
4. `node scripts/build.js examples/va-attribution.json examples/out --animated-svg`

IR 与三份产物入库，供直接查看；报告本身不入库（属外部项目素材），仅记录 sha256 以便追溯。
