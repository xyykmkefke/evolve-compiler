# Adapter：表格前后状态（P1 第三个领域）

> 2026-12-25 · IR：`examples/table-regression.json` · 产物：`examples/out/table-regression.html`、`examples/out/table-regression.svg`、`examples/out/table-regression.anim.svg`
> 目的：验证 schema v1.3 的 `rect` 任意宽高对**表格类**演示的实际价值（此前只能靠整行文本 + 角标记近似）。

## 数据（自造，不依赖外部仓库）

同一份订单表的两个版本，5 列 × 6 行，含 1 处改量、1 行删除、1 行新增：

| 变化 | 内容 |
| --- | --- |
| 改 | `A-101` 的 `qty` 12 → 15 |
| 删 | `A-104`（继电器）整行消失 |
| 增 | `A-106`（散热片）新增 |

原始 CSV 与生成脚本均为一次性产物，**不入库**（本仓库零领域代码）；复现方式见文末。

## 映射规则

| 表格语义 | IR 表达 |
| --- | --- |
| 表头底色 | `rect` + `w=表格总宽`、`h=30`（v1.3 宽高） |
| 行底色 | 每行一个 `rect` + `w=总宽`、`h=26`，奇偶行两种样式做斑马纹 |
| 未变化的行 | **整行一个 `text`**（按列宽 pad 对齐） |
| 变化的行 | 拆到单元格级（`text`），只有变化的单元格切 `chg` 样式 + `hold` 切换文本 |
| 删除行 | 整行单元 `a: 1→0`（`del` 红色样式） |
| 新增行 | 该行各单元 `a: 0→1`（`add` 绿色样式） |
| 时间轴（`dur=2400`） | `200` 表头与行底纹淡入 → `700` 行结构变化 → `1400` 单元格改量 → `2000` 结论 |

## 实测

| 项 | 值 |
| --- | --- |
| IR | 33 units / 75 keys / 11 styles，画布 229×282 |
| 单文件 HTML | 28430 B / gzip **8665 B**（toy 预算 30720 / 9216，余量仅 551 B） |
| SMIL 动画 SVG | 73 帧 / gzip 4636 B |
| 门禁 | `check-ir.py`、`build.js`、`check-artifact.py --tier toy` 全过 |

## 两次粒度教训（同一坑踩了两次）

初版把**每个单元格**都做成独立单元：49 units / 107 keys → raw 32624 B / gzip 10396 B，**超 toy 预算**。
改成「未变化的行用整行 text，只有变化的行拆单元格」后：33 units / 75 keys → 28430 B / 8665 B，通过。

这与 `docs/research/M2-外部Adapter接入.md` 的教训完全一致：**按需拆分粒度**。两次独立验证说明这条不是偶然，已写进 `docs/adapter-contract.md` §2.1。

## v1.3 带来的实际差别

| | v1.2（只有 `8*s` 方形） | v1.3（任意宽高） |
| --- | --- | --- |
| 行底色 | 只能用小方块拼或干脆不画 | 一个 `rect`，宽度 = 表格宽度 |
| 斑马纹 | 不支持 | 两种样式交替，`h=26` 精确行高 |
| 单元格高亮 | 只能换文字颜色 | 可以再加底色块（本期未用，留作后续） |

## 能力缺口（如实记录）

1. **文本无法与 rect 自动对齐**：整行 text 要靠 `len × fontSize × 0.6` 手算 pad，中文宽度按 0.6 估会偏窄（全角实际约 1.0），所以中文表格的列会轻微错位。
2. **无表格/网格原语**：行、列、合并单元格全靠 Adapter 自己算坐标。
3. **无裁剪**：单元格文字超长会溢出到相邻列，IR 没有 clip 概念。
4. 结论文字与统计文本只能用 `hold` 离散切换，做不了计数滚动动画（除非每个中间值都写一个 key）。

## 复现

1. 写两份 CSV（结构同上），用一次性脚本解析 → 生成 IR（脚本未入库，映射规则见上表）
2. `python scripts/check-ir.py examples/table-regression.json`
3. `node scripts/build.js examples/table-regression.json examples/out --animated-svg`
4. `python scripts/check-artifact.py examples/out/table-regression.html --tier toy`
