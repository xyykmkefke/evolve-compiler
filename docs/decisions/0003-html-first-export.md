# ADR-0003：导出后端以单文件 HTML 优先，视频后置

- 状态：已接受（v1.1 修订，2026-12-24）· M3 范围由 [ADR-0005](./0005-gif-backend.md) 部分修订（GIF 改为条件性后置）
- 日期：2026-12-24
- 决策者：项目维护者
- 修订依据：`docs/research/无盲区尽调.md`（E4 / A5 / A6 / F4）

## 背景

产物形态有 HTML 互动组件、SVG、GIF、MP4 多种。WebCodecs 虽有浏览器硬件编码，但必须配 muxer，且编码格式、容器、Safari 兼容、开源/CI Chromium 常缺 H.264、硬编码背压都构成复杂性与兼容性风险；过早投入会陷入视频工程而偏离核心。

## 决策

- **M0–M2 只做单文件 HTML**（Shadow DOM 隔离、零外部请求、目标 `<30KB`），它是本工具差异化主场（可嵌入博客 / README、打开即播、可交互）。
- SVG / GIF 放 M3；MP4 放 M4，使用 `mediabunny`（`mp4-muxer` 已弃用），它是 **exporter 侧依赖**（浏览器/CI 导出时用），**不进最终产物**；"MP4"为条件性承诺，底线是 `isConfigSupported()` 探测 + WebM/VP9 或 HTML/GIF 降级。
- 所有后端共享 `renderFrame` 产出的纯数据 `FrameDesc`，各自实现薄发射器 `paintCanvas` / `paintSVG`，**零重复求帧**（不重复解释 IR）。

## 理由

- 单文件 HTML 是"自带传播钩子"的载体，直接服务冷启动与演示目标，且最快跑通 M0。
- 注：Lottie 的跨平台流行主因是 AE→Bodymovin 的设计到工程交接，轻量是使能因素而非主因（订正原归因）；本 ADR 选 HTML 优先的理由是传播与 M0 成本，不借 Lottie 归因。

## 后果

- 正面：最快产出可演示物；规避早期视频兼容性泥潭。
- 代价：短期内不能导出 MP4；需在 README 明确路线图。
- 约束：
  - **产物零第三方运行时依赖**（不是"整个工具零依赖"，muxer 属 exporter 侧）；
  - 体积采用**分档预算**，M0 同时实测玩具样例与"20 步×30 单元×CJK"压力样例的真实 gzip，避免估算自欺；
  - Shadow DOM 隔离缺口需完整兜底：`:host { all: initial; display: block }` + 全内联样式 + 唯一前缀规避全局 `@font-face`/`@keyframes` + 不依赖 CSS 变量与根字体；严格隔离场景提供 iframe 边界（见 `无盲区尽调.md` A5）。
