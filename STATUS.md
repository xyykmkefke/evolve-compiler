# STATUS

> 当前状态快照 · 2026-12-24（v1.1 对抗尽调修订后）

## 阶段

- **立项**：完成（README、立项说明、技术基线、无盲区尽调、3 份 ADR、M0 验证规格、CONTRIBUTING、schema v1.1）
- **对抗性尽调**：完成（四路子代理证伪；修掉 5 个致命前提错误、6 处事实误引、订正生态位结论）
- **M0 可行性探针**：未开始

## 下一步

1. 按 schema v1.1 更新 `examples/m0-minimal.json`（补 `styles` 表、`text`/`focus`/`z` 下沉到 Key），扩展 `scripts/check-ir.py`。
2. 实现 `renderFrame(ir, t) → FrameDesc` + `paintCanvas` / `paintSVG` 薄发射器，跑 M0 生死线 K1–K5。
3. 补齐 `scripts/check-artifact.py` 与 `tests/` 至少一个真实用例，启用全部门禁。
4. 实测并填 `docs/research/M0-结论.md`。

## 已知边界与风险

- Shadow DOM 非完全隔离（`--*` / 全局 `@font-face`/`@keyframes` / `rem` 穿透），M0 显式兜底并实测。
- 字体度量跨 OS 差异不可消除 → 固定字体栈；跨 OS 像素一致**不作为生死线**（K2 已改为 FrameDesc 等价）。
- `mp4-muxer` 已弃用，MP4 后端用 `mediabunny`（exporter 侧依赖）、后置到 M4、能力探测 + 降级；"MP4"为条件性承诺。
- 生态位为**部分重叠**：代码/git 赛道已有 gitlogue / diffreel，差异化在领域无关 IR + 表格/内存/协议 Adapter + 单文件可嵌入播放器。
- 表达力边界：v1.1 仅 1:1 原语；1:N / 层级 / 连接线由 M1 的 ADR-0004 决策。

## 原则提醒

单一职责 · 零领域代码 · 产物零第三方运行时依赖 · 失败即不写入 · 产物即内核真跑结果 · 门禁须有可执行体
