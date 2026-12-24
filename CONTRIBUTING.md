# 开发流程规范

> 本地优先 · 零第三方运行时依赖 · gate-checked · 单职责

---

## 1. 分支与提交

- 主分支 `master`，始终可构建、可演示。
- 功能在 `feat/<short>` 分支开发，合并前必须通过门禁。
- 提交信息用约定式前缀：`feat:` / `fix:` / `docs:` / `test:` / `refactor:` / `chore:`，一句话说明意图。
- 每次里程碑（M0–M4）打 tag：`v0.1.0-m0` 等。

## 2. 门禁（任何写入前必须通过）

遵循"失败即不写入"原则，与 profile 管线一致：

1. **IR 校验**：`python scripts/check-ir.py <ir.json>` —— schema、版本、key 稳定性、关键帧单调性。
2. **确定性校验**：同一 `(ir, t)` 重复求帧哈希一致（M1 起）。
3. **体积门禁**：单文件 HTML `<30KB`、gzip `<9KB`（M0 起）。
4. **零依赖门禁**：导出产物不含 `<script src>`、`<link href>`、`@import`、外部 URL（M0 起）。
5. **测试**：`python -m unittest discover -s tests`（随实现增长）。

门禁脚本统一放 `scripts/`，kebab-case 命名；任何一项失败 → 停止合并与写入。

## 3. 架构决策（ADR）

- 影响架构的选择必须写 ADR，放 `docs/decisions/NNNN-kebab-case.md`，沿用 `0001` 起编号。
- ADR 记录：状态、日期、背景、决策、理由、后果。
- 不写 ADR 就不改架构；已接受的 ADR 如需推翻，写新 ADR 并标注旧 ADR 为 `已 superseded`。

## 4. 边界纪律

- 本仓库**不出现任何领域代码**（不 import 代码解析 / 表格 / 内存 / 协议库）。
- 领域适配一律在内容仓库侧，本仓库只认 `src/ir` schema 的 JSON。
- 导出产物不得引入第三方运行时依赖；编译期工具链（muxer / 解析器）与产物严格分离。

## 5. 里程碑节奏

每阶段先写 `docs/M<n>-验证.md`（目标 + 生死线），跑通并实测后再进下一阶段。任一生死线未过，记录结论并回退调整，绝不带着未过的门禁堆功能。当前进度见 [STATUS.md](./STATUS.md)。
