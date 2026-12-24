# ADR-0005：GIF 导出改为条件性 exporter 侧后端，M3 默认交付零依赖 SVG

- 状态：已接受（2026-12-24）· 部分修订 ADR-0003 的 M3 范围
- 日期：2026-12-24
- 决策者：项目维护者
- 关联：`docs/decisions/0003-html-first-export.md`、`docs/M3-验证.md`、`docs/research/无盲区尽调.md`（F1 / A5）

## 背景

ADR-0003 将 SVG / GIF 排在 M3，MP4 排在 M4，并确立两条硬约束：**产物零第三方运行时依赖**、**所有后端共享 `renderFrame(ir,t) → FrameDesc` 的纯数据帧描述**。M3 实际落地时，GIF 暴露出与这两条约束冲突的工程事实：

1. **Node 构建期无原生 Canvas 2D**：`paintCanvas(ctx, frame)` 依赖宿主 Canvas 2D 上下文；在无浏览器环境的 Node CLI 中栅格化帧，必须引入 `node-canvas` 等原生依赖，违反零依赖与 local-first 风格，并带来跨 OS 原生库编译与字体度量差异。
2. **零依赖自研位图字体无法覆盖 CJK**：内置 5×7 ASCII 位图字体不能表达 CJK 文本，与 `FrameDesc` 的 `text`/`fontFamily`/`fontSize` 语义及 ADR-0002 的固定字体栈确定性不等价，会导致 GIF 后端与 HTML/SVG 后端画面分叉（违反唯一真相源）。
3. **跨 OS 字体度量不可消除**（F1 已订正）：即使引入原生字体栈，跨 OS 像素一致也不成立，GIF 无法承担"跨后端像素级一致"的承诺。

与之相对，SVG 是矢量后端：可直接复用 `drawList(frame)` 与 `paintSVG(frame)` 的几何/样式规则，文本、CJK、层级、连接线与箭头均无需栅格化，纯文本单文件、零依赖、可嵌入。

## 决策

- **M3 默认交付零依赖 SVG 后端**：`src/exporters/paint.js` 的静态 `paintSVG(frame)`（t=0）与新增 `src/exporters/svg.js` 的 `paintAnimatedSVG(ir, opts)`（SMIL 帧切换动画），严格消费 `renderFrame` + `drawList` + `paintSVG`，不另写求帧逻辑。
- **GIF 改为条件性 exporter 侧后端**：仅在具备浏览器 Canvas 或 CI 侧依赖的环境生成，作为 exporter 侧工具链使用，**不进产物运行时、不进核心默认构建**；M4 MP4（mediabunny + WebCodecs）沿用同等条件性策略并保留能力探测 + 降级。
- **静态 SVG 作为兜底**：SMIL `<set display>` 在现代浏览器（Chrome / Firefox / Safari）可播放，但部分静态 SVG 渲染器（如 librsvg）不播放动画；需要静态帧时始终可用 `paintSVG(frame)` 产出的 `.svg`。

## 理由

- 守住「产物零第三方运行时依赖」与「唯一真相源是 FrameDesc」两条架构底线，不为 GIF 引入原生栅格化依赖或第二套字体度量。
- 矢量 SVG 在代码/表格/内存/协议演示的常见文字密集场景下清晰度与体积均优于 GIF，直接服务可嵌入定位。
- 诚实声明栅格后端的能力边界，与 v1.1 对抗尽调后「不做无法证伪承诺」的原则一致。

## 后果

- 正面：M3 零依赖交付、与 HTML 后端共享同一套绘制规则；避免陷入原生依赖与字体光栅化泥潭。
- 代价：不能开箱导出 GIF；需要 GIF 的用户须在具备 Canvas 的环境自建 exporter 侧桥接，且需自行接受跨 OS 字体度量差异。
- 约束：任何未来 GIF/MP4 后端仍须消费同一 `FrameDesc`，不得解释 IR 或硬编码画面；产物本身仍零第三方运行时依赖。
