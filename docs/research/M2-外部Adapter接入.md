# M2 外部验收：table-diff 真实 Adapter 端到端接入

> 日期：2026-12-24 · 性质：**外部侧验收记录**（不是本仓库自证生死线）
> 依据：`docs/adapter-contract.md` · `docs/M2-验证.md` 第 4 节「边界声明」 · ADR-0004 身份交接
> 结论：M2 遗留的「真实 Adapter 端到端接入」已闭环；本仓库仍零领域代码（Adapter / 夹具 / 产物均在外部内容目录）。

## 1. 为什么在这里记

M2 的 N1–N5 只覆盖本仓库可自证的编译器侧能力，「真实 table-diff Adapter 接入」按 CONTRIBUTING 边界纪律属于**外部内容仓库侧**验收，且用户先前限定只新建 1 个仓库，故 Adapter 落在工作区外部目录而非本仓库。本文档只记录该外部验收的过程与结论，不把领域代码带进本仓库。

## 2. 外部侧落点

| 项 | 路径 / 版本 |
| --- | --- |
| Adapter | `C:/Users/ASUS/Desktop/project/老项目推进/adapters/table-diff-adapter.js`（Node，零依赖） |
| 夹具 | `老项目推进/adapters/fixtures/orders-{old,new}.csv`（订单表：1 单元格变更、1 行删除、1 行新增、1 列新增） |
| 数据源 | `table-diff` v0.1.0 GitHub Release `table-diff.exe`（17.5 MB），`--key id --format json` 输出 `KeyDiffResult` |
| 产物 | `老项目推进/adapters/fixtures/orders.ir.{json,html,svg,anim.svg}` |

Adapter 只消费 table-diff 的 diff 结果（`key_column` / `column_diff` / `added_rows` / `removed_rows` / `changed_cells` / `unchanged_rows`）与两份原始 CSV，**不重造 diff 算法**；布局复用本仓库 `src/adapter/kit.js` 的 `gridLayout`（等宽网格契约）。

## 3. 语义映射

| table-diff 结果 | IR 表达（schema v1.2） |
| --- | --- |
| 表头 / 列结构变化 | 左右各一个整行 `text` 单元，新增列在文本前缀 `+` 并以高亮样式区分 |
| 未变更行 | 整行一个 `text` 单元（按列宽 pad 对齐），右表 `a: 0→1` 随整体淡入 |
| 变更行 | 拆到列级单元格，右表变更列 `hold` 保住旧文本、到切换点换新文本，`st` 切到高亮样式 |
| 变更单元格关联 | `kind:"link"` 从旧单元格 `right` 锚点到新单元格 `left` 锚点，`arrow: true` |
| 删除行 | 整行 `a: 1→0` + `st` 转 `muted` |
| 新增行 | 整行 `a: 0→1`，起点取被删除行位置（ADR-0004 身份交接），落位后转常规样式 |
| 焦点 | 变更阶段变更行 `focus=true`、其余压暗到 `0.35`（core 依 focus 唯一推导） |

时间轴（`dur=1600ms`，`fps=30`）：`200–600` 右表淡入 → `600–1000` 行增删与交接 → `1000–1400` 单元格变更/连线/焦点 → `1400–1600` 稳态。

## 4. 验收结果

| 项 | 结果 |
| --- | --- |
| IR 校验 | `check-ir.py` 通过：**18 units / 55 keys / 5 styles**，画布 570×180 |
| 构建 | `orders.ir.html` 25353 B、`orders.ir.svg` 1083 B、`orders.ir.anim.svg` 49 帧 |
| 体积门禁 | `[toy] raw=25353B gzip=7611B`（预算 30720 / 9216）**通过**；动画 SVG gzip 2211 B |
| 语义核对 | `t=1200` 时删除行 `1004` 已不可见；新增行 `1005` 出现且 `opacity=0.35`（非变更行被压暗）；变更行 `1001` 五个单元格 `opacity=1`；其余行 `0.35`；连线 `lk_1001_amount` 淡入中 `opacity=0.5` |

复现命令：

```bash
cd 老项目推进/adapters/fixtures
table-diff.exe orders-old.csv orders-new.csv --key id --format json > orders.diff.json
node ../table-diff-adapter.js orders.diff.json orders-old.csv orders-new.csv orders.ir.json
cd ../../evolve-compiler
python scripts/check-ir.py "../老项目推进/adapters/fixtures/orders.ir.json"
node scripts/build.js "../老项目推进/adapters/fixtures/orders.ir.json" <outdir> --animated-svg
python scripts/check-artifact.py <outdir>/orders.ir.html --tier toy
```

## 5. 本次暴露并修掉的真实问题

1. **单元格粒度直接用满会撑破体积预算**：初版「每单元格一个单元」产出 46 units / 135 keys，产物 raw 31406 B / gzip 9454 B，**超出 toy 档预算**。改为「仅变更行拆到列级、其余整行」后降到 18 units / 55 keys、25353 B / 7611 B 通过。结论：Adapter 应按「需要精确表达的粒度」拆单元，而不是机械地一单元格一单元；这也印证 A4「Adapter 承担布局与度量」的边界设定。
2. **重复时间戳关键帧**：初版把焦点压暗作为独立 key 追加，与已有的 `structEnd` / `changeStart` 同 `t`，被 `check-ir.py` 拒绝（同 id 内 `t` 必须严格递增）。改为按 `(id, t)` 合并字段（存在则原地写 `focus`）后通过。这是外部使用者最容易踩的 schema 约束，已由门禁准确拦下。

## 6. 结论

- M2 的「真实 Adapter 端到端接入」在外部侧闭环：真实 diff 工具 → 真实 JSON → 外部 Adapter → schema v1.2 IR → 单文件 HTML / 静态 SVG / SMIL 动画 SVG，全链路门禁通过。
- 本仓库未引入任何领域代码；`docs/adapter-contract.md` 的接入约定被实际验证可用（`gridLayout` 直接复用），仅需在文档中补两条实践提示：按需拆分单元粒度、焦点按 `(id,t)` 合并。
- toy 档预算对 18 units / 55 keys 的真实表格场景足够，无需新增中间档。

## 7. 外部语料回归（2026-12-25 20:50）

这份外部 IR 已逐字节复制为回归夹具 `tests/fixtures/external/table-diff-orders.ir.json`（来源锁 sha256 `9ffafd3e…`），
连同当时构建的 t=0 静态 SVG 作为冻结黄金样本 `table-diff-orders.svg`（sha256 `5f5c6966…`）；
来源、外部输入指纹与「换语料要改什么」记在同目录 `PROVENANCE.md`。守护测试：`tests/test_external_corpus.py` 6 项。

现状数字（运行时随 v1.4 颜色插值与 v1.4.3 DPR 长过，与 §4 的 25353 B 不同）：HTML **27961 B / gzip 8690 B**
（toy 预算 30720 / 9216，gzip 余 526 B）；静态 SVG 1083 B、anim SVG 98202 B 与 12-24 那份**逐字节一致**。

