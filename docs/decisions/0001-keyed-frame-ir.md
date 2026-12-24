# ADR-0001：以 Keyed Frame Sequence 作为唯一中间表示

- 状态：已接受（v1.1 修订，2026-12-24）
- 日期：2026-12-24
- 决策者：项目维护者
- 修订依据：`docs/research/无盲区尽调.md`（E1 / E4 / E5 / A1）

## 背景

工具要通用地表达"任意过程从 A 演进到 B"，但不同领域（代码 / 表格 / 内存 / 协议）的输入结构毫无共性。若工具直接解析领域输入，就会退化成多领域聚合平台，违背单一职责。

## 决策

定义唯一的中间表示 **Keyed Frame Sequence（IR）**：以带稳定 `id`（key）的 2D 单元为身份，配稀疏关键帧与焦点标记。工具只认 IR，不认领域；领域适配由各内容仓库的薄 Adapter 完成，产出符合 `src/ir` schema 的 JSON。

IR 的三个原语取自已验证的成熟实践：
- D3 `selection.data(data, key)` 的 keyed join（enter / update / exit；`selection.join` 是便捷写法，未弃用）
- `shiki-magic-move` 的 `KeyedTokensInfo` / `syncTokenKeys` 对齐思想（内部由 diff 派生，复制概念；原仓库已归档，改名 `@shikijs/magic-move`）
- `git-history` 经 `src/airframe/airframe.js:createAnimation` 编译出的 `(t, targets) => style` 纯时间函数先例（**不存在** `animation(t, lines)` 这一 API）

## 理由

- **通用性与具体性解耦**：只借用编译器的 IR 解耦（Adapter→IR→exporters），不含解析/类型/优化遍；意义来自 Adapter 分配的稳定 `id` 与变更语义，而非笼统的"意义来自源码"。
- **身份粒度 + 插值，而非 keyed 打败 diff**：diff（如 Myers 行级、GumTree 的 move-aware 树级）与 keyed 身份是互补层——GumTree 正是为解决"整行增删跳跃"而生，Magic Move 的 keyed 对齐也由 diff 派生。本 IR 的取舍是**以稳定 `id` 承载可插值实体**，不是把 diff 立为反派。
- **稀疏关键帧优于全帧快照**：保留插值价值、控制体积。

## 后果

- 正面：一个仓库服务所有领域；M2 起接新领域只需写 Adapter。
- 代价：Adapter 需自行保证 `id` 稳定并承担布局/字形度量（见 A2 边界）；IR 版本字段 `v` 预留演进空间。
- **表达力边界（诚实声明）**：v1.1 仅支持 1:1 实体的平移/缩放/淡入淡出/聚焦/文本离散切换；1:N 分裂、N:1 合并、层级容器、连接线列为 M1 的 ADR-0004 决策，不预先承诺。
- 约束：任何"为某个领域加特判"的 PR 一律拒绝，应落在 Adapter 侧。
