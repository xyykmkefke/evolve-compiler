# 开发流程规范

> 本地优先 · 产物零第三方运行时依赖 · gate-checked · 单职责

---

## 1. 分支与提交

- 主分支 `master`，始终可构建、可演示。
- 功能在 `feat/<short>` 分支开发，合并前必须通过门禁。
- 提交信息用约定式前缀：`feat:` / `fix:` / `docs:` / `test:` / `refactor:` / `chore:`，一句话说明意图。
- 每次里程碑（M0–M4）打 tag：`v0.1.0-m0` 等。

## 2. 门禁（任何写入前必须通过）

遵循"失败即不写入"原则，与 profile 管线一致。**每项标注启用状态，未启用项不得视作已通过**（修复空头门禁）：

| # | 门禁 | 命令 | 状态 |
| --- | --- | --- | --- |
| 1 | IR 校验 | `python scripts/check-ir.py <ir.json>` —— schema v1.1、版本、id 唯一/引用完整、时间戳单调与边界；`scripts/build.js` 写入前自动执行 | **已启用** |
| 2 | 确定性 / 帧等价 | `python -m unittest discover -s tests`（K1 规范化哈希、K2 两后端 drawList 全字段等价） | **已启用** |
| 3 | 体积门禁 | `python scripts/check-artifact.py <artifact.html> [--tier toy\|stress]` —— 分档预算，玩具与压力样例均已实测 | **已启用** |
| 4 | 零依赖与隔离门禁 | 同上脚本：禁外部 URL/脚本/样式、要求 closed Shadow DOM、`:host{all:initial}`、样式作用域前缀、禁止全局 `__evolve_ir` | **已启用** |
| 5 | 单元测试 | `python -m unittest discover -s tests`（54 个真实用例：M0 9 + M1 8 + M2 12 + M3 5 + M4 13 + v1.3 7，含隔离、层级/连接线、编解码无损、Adapter SDK、SMIL 动画 SVG、视频桥接与 rect 宽高） | **已启用** |

门禁脚本统一放 `scripts/`，kebab-case 命名；任何**已启用**项失败 → 停止合并与写入。

## 3. 架构决策（ADR）

- 影响架构的选择必须写 ADR，放 `docs/decisions/NNNN-kebab-case.md`，沿用 `0001` 起编号。
- ADR 记录：状态、日期、背景、决策、理由、后果。
- 不写 ADR 就不改架构；已接受的 ADR 如需推翻，写新 ADR 并标注旧 ADR 为 `已 superseded`。

## 4. 边界纪律

- 本仓库**不出现任何领域代码**（不 import 代码解析 / 表格 / 内存 / 协议库）。
- 领域适配一律在内容仓库侧，本仓库只认 `src/ir` schema 的 JSON。
- **导出产物**不得引入第三方运行时依赖；exporter 侧工具链（muxer / 解析器，如 mediabunny、shiki、elkjs）与产物严格分离。

## 5. 里程碑节奏

每阶段先写 `docs/M<n>-验证.md`（目标 + 生死线），跑通并实测后再进下一阶段。任一生死线未过，记录结论并回退调整，绝不带着未过的门禁堆功能。当前进度见 [STATUS.md](./STATUS.md)。
