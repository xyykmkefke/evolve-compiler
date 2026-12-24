# STATUS

> 当前状态快照 · 2026-12-24

## 阶段

- **立项**：完成（README、立项说明、技术基线、3 份 ADR、M0 验证规格、CONTRIBUTING）
- **M0 可行性探针**：未开始

## 下一步

1. 建 `examples/m0-minimal.json`（两帧各 5 单元）与 `scripts/check-ir.py`（IR 校验门禁）。
2. 实现 `renderFrame(ir, t)` 最小纯函数 + HTML/SVG 两后端，跑 M0 生死线 K1–K5。
3. 实测并填 `docs/research/M0-结论.md`。

## 已知边界与风险

- Shadow DOM 非完全隔离（`--*` / 全局字体 / `rem` 穿透），M0 显式兜底。
- 字体度量跨 OS 差异可能破坏跨后端一致性，M0 固定字体栈。
- `mp4-muxer` 已弃用，MP4 后端用 `mediabunny` 且后置到 M4。
- 生态位"空白"为强证据推断，M0 前补一次人工检索。

## 原则提醒

单一职责 · 零领域代码 · 零第三方运行时依赖 · 失败即不写入 · 产物即内核真跑结果
