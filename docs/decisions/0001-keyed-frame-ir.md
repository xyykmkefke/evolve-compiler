# ADR-0001：以 Keyed Frame Sequence 作为唯一中间表示

- 状态：已接受
- 日期：2026-12-24
- 决策者：项目维护者

## 背景

工具要通用地表达"任意过程从 A 演进到 B"，但不同领域（代码 / 表格 / 内存 / 协议）的输入结构毫无共性。若工具直接解析领域输入，就会退化成多领域聚合平台，违背单一职责。

## 决策

定义唯一的中间表示 **Keyed Frame Sequence（IR）**：一串帧，每帧由带稳定 `id`（key）的 2D 单元 + 稀疏关键帧 + 焦点标记组成。工具只认 IR，不认领域；领域适配由各内容仓库的薄 Adapter 完成，产出符合 `src/ir` schema 的 JSON。

IR 的三个原语取自已验证的成熟实践：
- D3 `selection.data(data, key)` 的 keyed join（enter / update / exit）
- `shiki-magic-move` 的 `KeyedTokensInfo` / `syncTokenKeys` 对齐思想（复制概念，非归档仓库）
- `git-history` 的纯 `animation(t, lines)` 求帧

## 理由

- **通用性与具体性解耦**：工具是编译器，意义来自接入的源码；具体性由输入注入，工具本身不空壳也不锁死领域。
- **keyed 优于 diff**：diff 为文本设计，会产生"整行删除再新增"的跳跃；keyed 身份保持实体连续，跨领域成立。
- **稀疏关键帧优于全帧快照**：保留插值价值、控制体积（Lottie 用 JSON 而非位图序列的根本原因）。

## 后果

- 正面：一个仓库服务所有领域；M2 起接新领域只需几十行 Adapter。
- 代价：Adapter 需自行保证 `id` 在相邻帧间稳定；IR 设计必须一次做对（版本字段 `v` 预留演进空间）。
- 约束：任何"为某个领域加特判"的 PR 一律拒绝，应落在 Adapter 侧。
