# STATUS

> 当前状态快照 · 2026-12-24（M2 编译器侧通过，tag `v0.3.0-m2`）

## 阶段

- **立项**：完成（README、立项说明、技术基线、无盲区尽调、ADR-0001..0003、M0 验证规格、CONTRIBUTING、schema v1.1）
- **对抗性尽调**：完成（四路子代理证伪；修掉 5 个致命前提错误、6 处事实误引、订正生态位结论）
- **M0 可行性探针**：完成（K1–K5 全 PASS，9/9 测试，5 项门禁全启用；`docs/research/M0-结论.md`）
- **M1 表达力扩展**：完成（ADR-0004、schema v1.2、层级容器 `parent` + 连接线 `link`、L1–L5 全 PASS、17/17 测试；`docs/research/M1-结论.md`）
- **M2 编译器侧**：完成（导出层字典/delta 编码、领域无关 Adapter SDK 与接入契约、1:N 身份交接样例；N1–N5 全 PASS、29/29 测试；`docs/research/M2-结论.md`）

## 下一步

1. **外部内容仓库侧**：按 `docs/adapter-contract.md` 接入真实 table-diff 两帧表格 Adapter（本仓库不内置领域代码、不新建内容仓库）。
2. 精简 `bundle.js` 或按 IR 规模条件启用编码，缓解 toy 档固定解码器开销（当前 gzip 余量仅 456–671 B）。
3. 评估颜色插值 / 旋转需求；若真实场景需要 1:N 拓扑重写，另写 ADR-0005。
4. 真实浏览器宿主 CSS 注入回归（当前为 DOM stub + 静态不变量验证）。

## 已知边界与风险

- Shadow DOM 非完全隔离（`--*` / 全局 `@font-face`/`@keyframes` / `rem` 穿透），M0 显式兜底并实测。
- 字体度量跨 OS 差异不可消除 → 固定字体栈；跨 OS 像素一致**不作为生死线**（K2 已改为 FrameDesc 等价）。
- `mp4-muxer` 已弃用，MP4 后端用 `mediabunny`（exporter 侧依赖）、后置到 M4、能力探测 + 降级；"MP4"为条件性承诺。
- 生态位为**部分重叠**：代码/git 赛道已有 gitlogue / diffreel，差异化在领域无关 IR + 表格/内存/协议 Adapter + 单文件可嵌入播放器。
- 表达力边界：v1.2 支持 1:1 keyed + 层级容器 + 连接线；1:N/N:1 由 Adapter 侧显式身份交接，若证明不足由 ADR-0005 裁决；颜色插值/旋转推迟至 M2 后阶段评估。
- 体积优化权衡：字典/delta 编码使 stress 档 gzip 由 15929 B 降至 13638 B，但固定解码器内联使 toy 档 gzip 增约 1.56 KB、余量仅 456–671 B（详见 `docs/research/M2-结论.md` 第 2 节）。
- CJK 锚点度量：`text.length * fontSize * 0.6 * s` 为等宽近似，全角字符会低估宽度（详见 `docs/research/M1-结论.md` 第 4 节）。

## 原则提醒

单一职责 · 零领域代码 · 产物零第三方运行时依赖 · 失败即不写入 · 产物即内核真跑结果 · 门禁须有可执行体
