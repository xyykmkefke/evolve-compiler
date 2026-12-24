# ADR-0006：M4 视频导出采用零依赖 MediaRecorder 主路径 + 宿主注入 mediabunny/WebCodecs 可选路径

- 状态：已接受（2026-12-24）· 承接 [ADR-0003](./0003-html-first-export.md) 与 [ADR-0005](./0005-gif-backend.md)
- 日期：2026-12-24
- 决策者：项目维护者
- 关联：`docs/decisions/0003-html-first-export.md`、`docs/decisions/0005-gif-backend.md`、`docs/M3-验证.md`、`docs/M4-验证.md`、`v0.4.0-m3`

## 背景

ADR-0003 将 MP4 排在 M4，指定 `mediabunny`（`mp4-muxer` 已弃用）为 **exporter 侧依赖**，并明确「MP4 为条件性承诺」，底线是 `isConfigSupported()` 探测 + WebM/VP9 或更早产物降级；ADR-0003 与 ADR-0005 共同确立两条不可让渡的架构硬约束：

1. **产物零第三方运行时依赖**：exporter 侧工具链（muxer / 解析器）与最终产物严格分离；
2. **唯一真相源是 `FrameDesc`**：所有后端共享 `EvolveCore.renderFrame(ir, t) → FrameDesc`，由薄发射器 `EvolvePaint.paintCanvas(ctx, frame)` / `paintSVG(frame)` 消费，**零重复求帧、不解释 IR**。

M3 已验证零依赖 SVG 后端与条件 bundle 体积回收（S1–S5 全 PASS，34/34 测试，tag `v0.4.0-m3`），并把 GIF 裁决为条件性 exporter 侧后端：Node 构建期无原生 Canvas 2D，自研位图字体无法覆盖 CJK，跨 OS 字体度量不可消除。M4 视频导出面对完全相同的宿主能力与字体边界，因此沿用 ADR-0005 的条件性策略：**能力探测 + 降级 + 失败即不写入**，不把视频能力伪装成开箱即用的通用承诺。

## 决策

- **新增 `src/exporters/video.js`**：UMD 模块，**零第三方依赖、不进单文件 HTML 产物**，仅作 exporter 侧浏览器桥接；导出 `probeVideoSupport(opts)`、`recordVideo(ir, opts)`、`exportVideoWithWebCodecs(ir, opts)` 三个接口，接口契约以主线锁定版本为准。
- **主路径（零依赖 MediaRecorder）**：`recordVideo(ir, opts)` 严格逐帧以 `t_i = i * 1000 / fps` 调用 `EvolveCore.renderFrame(ir, t_i)` → `EvolvePaint.paintCanvas(ctx, frame)`，用 `canvas.captureStream(fps)` + `MediaRecorder` 录制；不支持或异常时返回 `{ blob: null, fallback: 'html' | 'svg', reason }`，**失败即不写入**。
- **能力探测与降级链**：`probeVideoSupport(opts)` 按 `video/mp4;codecs=avc1.42E01E` → `video/webm;codecs=vp9` → `video/webm;codecs=vp8` → `video/webm` 顺序探测；若 `VideoEncoder.isConfigSupported` 可用**且**宿主注入 mediabunny muxer 工厂，则标记 `webcodecs` 策略。探测结果结构化输出（候选 MIME / 支持状态 / 选定策略 / 降级原因），全不支持时回退 HTML 或 SVG 并返回 `blob: null`。
- **可选路径（宿主注入 mediabunny / WebCodecs）**：`exportVideoWithWebCodecs(ir, opts)` 的 muxer 由宿主注入（mediabunny 实例），逐帧 `renderFrame` + `paintCanvas` → `VideoFrame` → `VideoEncoder` → `muxer.addVideoChunk`；**不内置第三方库**，未注入时明确降级，不私自加载 CDN 或打包 muxer。
- **浏览器侧演示页**：`examples/m4-export-demo.html` 为导出演示页（**非产物**），相对路径加载本地源码，无外部 CDN；用于人工在真实浏览器中验证探测、录制与注入路径。
- **承诺口径**：**MP4 为条件性承诺**，仅在具备相应编码器与容器能力的宿主环境成立；无法兑现时按降级链交付 WebM 或 HTML/SVG，绝不以空文件、静态图冒充视频。

## 理由

- 零依赖 MediaRecorder 主路径无需在仓库内打包任何 muxer，守住「产物零第三方运行时依赖」与 local-first 风格，同时让浏览器宿主开箱可试。
- 宿主注入 mediabunny/WebCodecs 可选路径满足 ADR-0003 的 MP4 规划，又把第三方库的版本、许可、容器封装责任留在宿主侧；WebCodecs 编码能力与 H.264 容器支持依平台而异，故须以 `isConfigSupported` 与探测链先裁决，不预设成功。
- 两条路径共用 `renderFrame` + `paintCanvas` 逐帧驱动，与 HTML/SVG 后端共享同一 `FrameDesc` 真相源，杜绝第二套求帧或画面分叉。
- 失败即不写入与结构化降级理由使能力边界可证伪，符合「不做无法证伪承诺」的 v1.1 尽调原则。

## 后果

- 正面：M4 在不引入第三方运行时依赖、不改核心帧内核的前提下提供浏览器侧视频导出桥接；宿主具备能力时可获 MP4/WebM，否则有确定降级路径。
- 代价：不能承诺所有环境开箱导出 MP4；需要真实视频文件的用户须在具备 WebCodecs/MediaRecorder 的浏览器中运行，或由宿主自行注入 mediabunny muxer。
- 约束与诚实边界：
  - **真实浏览器 MP4/WebM 编码需具备 WebCodecs / MediaRecorder 的环境实测**，属外部环境验收项，不计入本仓库自证范围；
  - **Node 无原生 Canvas 2D / VideoEncoder**，仅能以 Web API stub 验证探测顺序、降级链与逐帧驱动，**不伪称已产出真实 MP4 文件**；
  - 跨 OS 字体度量与 CJK 字形差异沿用 ADR-0002 / ADR-0005 风险：固定字体栈仅保证 `FrameDesc` 等价，栅格视频的像素级一致不作为承诺；
  - `src/exporters/video.js` 不进单文件 HTML 产物，不得被 `scripts/build.js` 内联；演示页亦非产物，不受产物体积门禁约束，但须无外部 CDN。
