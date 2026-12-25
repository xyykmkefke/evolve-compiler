# STATUS

> 当前状态快照 · 2026-12-25（tag `v1.4.2` + npm `evolve-compiler@1.4.2`，85/85 测试，CI 全绿，schema v1.4，文档守卫六项）

## 最近一次变更（2026-12-25 接手后更新）

- **同行机制层学习（19:05）**：新文档 `docs/research/同行学习.md` —— 对 4 个直接同行（diffreel / gitlogue / popkorn / shiki-magic-move）与 7 个相邻项目做 GitHub API + README + 源码目录核验（数据为当日快照），给出横向对照（输入 / IR / 对齐 / 求帧 / 输出 / 依赖 / 领域）与 5 条学到的东西：①时间轴要贴用户心智（diffreel 的 steps 步模型 vs 我们 keyed 关键帧；IR 不动）；②focus 压暗 30% 与 `DIM_FACTOR=0.35` 独立收敛；③用外部标准语料做回归（popkorn 160 文件 Lottie 语料、97.2% round-trip、meanDelta ≤ 5.72/765）—— 我们缺外部语料；④diffreel 2× 渲染 + Lanczos 下采样，而我们的 canvas 是 1×（`canvas.width = ir.w`）HiDPI 发虚；⑤render_frames 式「让 AI 自检帧」与我们的截图哈希断言同源。另列 3 条**候选不主动做**：Adapter 侧 step 糖 / 外部语料兼容回归 / DPR-aware canvas（toy 档 table-regression gzip 9192/9216，余 24 B，动前先谈预算）。**本轮不改能力**（ADR-0008 仍成立），只加文档；README「技术基线与尽调」补了指针。
- **控制字符写坏被守卫抓到（18:40）**：上一轮写 STATUS 的 FFmpeg 路径时，`\t` / `\f` 两个转义把 `E:\tools\ffmpeg\ffmpeg.exe` 写成了 `E:<TAB>ools<FF>fmpeg…`——渲染出来看不出来，正文已经坏了。修：STATUS 与项目记录里的路径文本还原为正常反斜杠；把「正文无不可见控制字符（U+0000–U+0008 / U+000B / U+000C / U+000E–U+001F）」折进守卫第 1 项（扫 README / STATUS / CONTRIBUTING / docs；不新增检查项，仍六项），`tests/test_docs_guard.py` 增 1 项（11 → 12，**总测试 83/83**）；负向验证：往 STATUS 注入一个换页符，守卫点名「STATUS.md:8 含不可见控制字符 U+000C」，还原后六项全过。
- **浏览器端绘制耗时补测（18:55）**：`docs/scale-and-performance.md` 的待办「未测 `paintCanvas` 绘制耗时」已补——新增 `scripts/bench-paint.mjs`（CDP 驱动 Edge headless，`--disable-gpu` 软件光栅，每例 60 帧；paint = `paintCanvas` 调用，flush = 再 `getImageData(1×1)` 强制落栅格，total = `renderFrame`+paint+flush 即播放器每帧路径）。实测 total p50：`va-attribution` 0.2 ms、`m0-stress` 2.1 ms、合成 2000 keys / 200 units 2.0 ms（p99 2.9 / 5.2 / 3.2 ms）→ **绘制也不是瓶颈**（60fps 预算 16.7 ms）。同时在 `scripts/analyze.mjs` 增 `--synthetic keys:units` 与 `--emit <dir>`（把 scale 文档的 2000 / 10000 keys 两行合成 IR 变成可复现命令，产过 `check-ir.py`）；`docs/analyze.md` 用法同步。新增 `tests/test_bench.py` 2 项（无浏览器则 skip 那项）→ **85/85 测试**。另修 `docs/browser-verification.md` 第 2 条旧边界（「真实视频编码未验证」是 T0.2 之前写的）改为指向 T0.2 实测。
- **5 分钟上手判据走查（18:25）**：ROADMAP P3 的判据「从 README 到跑出自己的一份动画 ≤ 5 分钟」此前没有实测记录。走查发现 README 只给了仓库内 `examples/*.json` 的命令、没有可直接抄的最小 IR；已补「写你自己的第一份动画（5 分钟）」小节（4 key 的 my-first.json：方块 20→80px 蓝→绿 + 说明文字右移换词，一条 `npx evolve-compiler@1.4.2 build my-first.json out --animated-svg`）。从 README 片段原样抽出 JSON → `build` 实测 0.22 s（npx 热缓存 1.7 s），产出 html/svg/anim.svg 三件，过 toy 门禁（raw 22277 / gzip 8047）。诚实注：走查人是作者本人、非盲测新手，计时不含首次拉 npx 包。
- **跨播放器解码补测（18:15）**：此前记录的「跨播放器未实测——本机无 ffmpeg」其实是 PATH 上找不到：FFmpeg 6.0（`E:\tools\ffmpeg\ffmpeg.exe`，`ffmpeg version 6.0-essentials_build-www.gyan.dev`）在盘上但不在 PATH（PATH 里那条 `…/ffmpeg/bin` 目录不存在）。用这一独立解码器（libavcodec）对三份落盘视频完整解码：WebM 96 帧 / 3.29 s、recordVideo MP4 93 帧 / 3.29 s、WebCodecs + mediabunny MP4 97 帧 / 3.20 s —— **与浏览器 mediabunny 回读逐项一致**，均退出码 0、零错误。新增 `scripts/verify-decode-ffmpeg.mjs`（FFmpeg 为外部工具、找不到退出码 2 不伪造通过；`--expect-frames` 不符退出码 1；负向验证通过）。诚实边界：recordVideo 的 MP4 帧间隔实测 17–67 ms 抖动，FFmpeg 重封装到 null muxer 时取整到 1/30 槽有 9 处 dts 警告（解码 93 帧不受影响）；WebM 与 WebCodecs 路径零警告；**仍未验证**真实剪辑软件对 fMP4 的导入兼容性。详见 `docs/research/T0.2-视频实测.md` §7。
- **v1.4.2 发布（18:05）**：纯文档/守卫版（`src/` 与 `examples/out` 零改动，代码行为与 1.4.0 相同）——把「当前快照声明纳入守卫」（第 6 项扩到 STATUS 快照头 / ROADMAP 基线行 / README 状态行 / ROADMAP 正文「N 项测试」，`tests/test_docs_guard.py` 7 → 11 项自测）与上一轮修掉的文档漂移一起带上 npm。`package.json` 1.4.2、README 的 Action/npx 引用同步为 `@v1.4.2` / `@1.4.2`、状态行 v1.4.2、`--help` 仍为 v1.4（兼容 v1.1–v1.3）；**82/82 测试**；`pack-check` 14 文件 / 34.6 KB tarball / 95.8 KB 解包。**GitHub 侧**：commit `d11f149`（master = origin/master）、标注 tag `v1.4.2`、Release 31 附件（非 draft / 非 pre）、CI 的 master / tag / release 三个 run 全 success。**npm 侧**：`npm publish` 成功、`dist-tags.latest = 1.4.2`；干净目录 `npx evolve-compiler@1.4.2 --version` → `1.4.2`、`--help` 显示 schema v1.4（兼容 v1.1–v1.3）、`build` 到含空格中文路径产物过 toy 门禁（raw 23009 / gzip 8161）、包内 README 即 1.4.2 状态行（82/82）。
- **快照头也纳入守卫（17:49）**：v1.4.1 发布时只改了正文——`STATUS.md` 首部快照头与 `docs/ROADMAP.md` 基线行仍写着「v1.4.0 / 71 测试」，README 状态行与 ROADMAP §0 也还是旧计数；ROADMAP 现状表两行（「npm 0.7.0、无 Action」「颜色插值无需求」）停在 v0.7.0 时代，STATUS「下一步 #1」还写着「当前 1.4.0、`0.0.0-stage` 待有凭据时改文案」。本轮先改文档（真值：tag `v1.4.1`、npm 1.4.1、`pack-check` 14 文件 / 34.6 KB tarball / 95.9 KB 解包、82 测试），再把四处「当前快照声明」纳入守卫第 6 项：STATUS 快照头（tag / npm / N/N 测试）、ROADMAP 基线行（tag / schema / N/N 测试）、README 状态行（vX.Y.Z / N/N 测试）、ROADMAP 正文「N 项测试」；`tests/test_docs_guard.py` 增 4 项（7 → 11，总测试 78 → **82**）——**改守卫先跑了一遍：七处真实漂移全部被点名**（含行号），改完文档后六项全过。
- **文档守卫从五项扩到六项**：新增「版本与计数一致」——查 ① `package.json` 版本 = 最新 `vX.Y.Z` tag（直接防 v1.4.0 那次「tag 先推、版本后升」重演）；② README 的 Action 引用 `@vX.Y.Z` = 最新 tag；③ README 的 `npx evolve-compiler@X.Y.Z` = `package.json`；④ README/CONTRIBUTING 声明的测试计数 = `tests/` 里静态 `def test_` 数。同时把「schema 版本一致」的扫描面从 README 扩到 CONTRIBUTING。
- **修掉四处真实漂移**：README 测试数「64 项」→ 71、Action 示例 `@v1.0.0` → `@v1.4.0`、过期的 tarball 体积写死值改为「以 `pack-check` 实测为准」、CONTRIBUTING 门禁表写 `schema v1.1` → v1.4 且测试数「56 个」→ 71（明细不再枚举，只留总数交守卫核对）。
- **README 补 npm 版本徽章**（此前只有 ci / releases 徽章，npm 已发布却不显示版本）。
- **CONTRIBUTING 新增第 6 节「发版顺序」**：把 v1.4.0 踩过的顺序坑写成六步，含「不要并发 dispatch 两次 release（`--clobber` 资产同名竞争）」。
- 守卫有效性做过负向验证：注入 Action 版本、测试计数、`package.json` 版本、CONTRIBUTING 的 schema 版本四类漂移，均被精确报出（带行号）；还原后六项全过。产物未改动，`examples/out` 与 v1.4.0 tag 逐字节一致。
- **同一轮追加（15:30）**：CLI `--help` 里写着「符合 schema v1.3（兼容 v1.1/v1.2）」——消费者第一手文档，因守卫只扫 `.md` 而长期漏检；已改为 v1.4 / 兼容 v1.1–v1.3，并把「schema 版本一致」的扫描面扩到 `bin/evolve-compiler.js`（真值取 `scripts/check-ir.py` 首部，同时核对版本与兼容列表，负向验证三条问题全部命中）。另做消费者视角端到端 10 项（`npm pack` → 干净目录安装 → `--help`/`--version`/`check` 合法·非法·缺参·无文件/`build` 到含空格与中文的路径·`--animated-svg`/嵌套不存在目录/未知命令/产物过 toy 门禁），全部通过，无缺陷。
- **v1.4.1 发布（16:18）**：纯文档/守卫修正版（代码行为与 1.4.0 相同）——把 `--help` 的 schema 声明修正（schema v1.3 → v1.4，此前 npm 1.4.0 里仍是旧文案）、README/CONTRIBUTING 四处漂移、npm 徽章、CONTRIBUTING §6 发版顺序、文档守卫六项 + 自测 7 项一起带上 npm。`package.json` 1.4.1、README 的 Action/npx 引用同步为 `@v1.4.1` / `@1.4.1`、`--help` 显示 v1.4（兼容 v1.1–v1.3）；**78/78 测试**。
- **守卫自己也有判据了（16:10）**：`scripts/check-docs.mjs` 增 `--root <dir>`（默认行为不变，供测试指向临时仓库），新增 `tests/test_docs_guard.py` 7 项——临时最小仓库正例须六项全过，六类漂移分别注入须被点名（package.json 版本 / README 测试计数 / Action 版本 / CLI help schema / CONTRIBUTING schema / 断链）。**测试数 71 → 78，守卫立刻自指报错要求 README 与 CONTRIBUTING 改数字**——上一轮靠手工 sed 做的负向验证至此固化。全量 78/78 通过。

## 阶段

- **立项**：完成（README、立项说明、技术基线、无盲区尽调、ADR-0001..0003、M0 验证规格、CONTRIBUTING、schema v1.1）
- **对抗性尽调**：完成（四路子代理证伪；修掉 5 个致命前提错误、6 处事实误引、订正生态位结论）
- **M0 可行性探针**：完成（K1–K5 全 PASS，9/9 测试，5 项门禁全启用；`docs/research/M0-结论.md`）
- **M1 表达力扩展**：完成（ADR-0004、schema v1.2、层级容器 `parent` + 连接线 `link`、L1–L5 全 PASS、17/17 测试；`docs/research/M1-结论.md`）
- **P0 硬化**：完成（2026-12-25）——① 真实浏览器验收 9/9（Edge headless 截图，抓并修掉两个真 bug：产物缺 `<body>` 导致 canvas 落进 head 而全白；`letter-spacing` 等可继承属性穿透组件）；② 测试治理（`docs/test-policy.md`：断言只锁契约不锁快照）；③ 1 万 keys 实测（p99 12.3 ms、raw 586 KB / gzip 52.9 KB，反推单文件实用上限约 2000 keys，见 `docs/scale-and-performance.md`）；④ 随机化测试（合法/非法各 120 例，抓到校验器未校验 t 严格递增的漏洞并修复）；⑤ CI 双 OS 矩阵 + Node 18/20/22 兼容 job + tag→Release 自动化。56/56 测试。T0.2 真实视频编码于 2026-12-25 后补实测通过（`docs/research/T0.2-视频实测.md`），P0 四项全部完成。
- **P1 通用性证明**：完成（2026-12-25，`v0.7.0`）——三个领域共用一个 IR 且 `git diff src/core` 为空：内存堆（Python 真实对象图，`parent` 5 层 + `link` + rect 宽高）、协议轨迹（本地真实 HTTP 请求，302/404/慢响应）、表格回归（v1.3 rect 画网格，按需拆分单元格）。规则见 `docs/adapter-*.md`。
- **P3 分发**：完成（2026-12-25，随 `v1.0.0`）——`scripts/analyze.mjs`（体积构成）、`scripts/build-index.mjs`（样例索引页）、`examples/edge`（8 合法 + 4 非法边界样例）、`scripts/check-docs.mjs`（当时五项，2026-12-25 扩为六项）已在 `v0.7.0` 落地；本次补齐：**T3.1 npm 包**（`evolve-compiler` 已发布，`tools/pack-check.mjs` 纳入 CI）、**T3.2 composite Action**（`.github/actions/evolve-build`，pass/warn/block 三态由 CI `action-smoke` 实跑验证）、**T3.4 README 顶部自动播放 banner**（由真实产物生成循环 SMIL，CDP 实测推进）。双 OS 矩阵验证跨平台逐字节一致；tag→Release 自动化。
- **schema v1.3（rect 宽高）**：完成（2026-12-25，ADR-0007）——`Key` 增可选可插值 `w`/`h`（仅 `rect`），FrameDesc 输出 `w`/`h`（text/link 为 null），缺省退化 `8*s` 保持旧 IR 与旧产物逐字节不变；锚点包围盒改读真实尺寸，link 端点随之变准。54/54 测试（新增 7 项 v1.3 用例）；`test_m2_bundle` 的整帧哈希基线改为「剔除新增字段后比对」，并把 ±64B 脆弱断言换成「余量 ≥1KB」。
- **schema v1.4（颜色插值）**：完成（2026-12-25，ADR-0008）——按三个真实 Adapter 缺口裁决后仅采纳颜色插值：`Key` 增可选 `fill`/`stroke`（`#RGB`/`#RRGGBB`，不带 alpha），sRGB 通道线性插值、受 `e`/`hold` 控制、稀疏继承，任一端点未声明退化为离散样式色；`check-ir.py` 拒绝非法色，bundle extras 无损透传，两后端复用同一 FrameDesc。71/71 测试（新增 7 项 v1.4 用例，含全量旧样例 FrameDesc 与 v1.3 逐字节比对）；新增 `examples/color-transition.json` 演示状态渐变，真实浏览器 canvas 读像素确认蓝→橙→绿渐变。内核增量使 `test_m2_bundle` 余量断言由 ≥1KB 调整为 ≥512B（实测最紧余量 826/876B；硬门禁 raw≤30720 / gzip≤9216 未放宽）。
- **跨界 demo**：完成（2026-12-24）——把 visual-assert 的真实归因报告（corpus/font-011，9 区域 / aa+font+drift / pass）编译成 3.2 s 演进动画：`examples/va-attribution.json`（21 units / 79 keys）+ 单文件 HTML（gzip 7642 B）+ 97 帧 SMIL SVG（gzip 3010 B）；暴露能力缺口「`rect` 无任意宽高」已记入 `docs/demo-visual-assert-归因动画.md`。
- **M2 编译器侧**：完成（导出层字典/delta 编码、领域无关 Adapter SDK 与接入契约、1:N 身份交接样例；N1–N5 全 PASS、29/29 测试；`docs/research/M2-结论.md`）
- **M3 SVG 后端**：完成（SMIL 动画 SVG、GIF 条件性裁决 ADR-0005、条件 bundle 回收 toy 余量；S1–S5 全 PASS、34/34 测试；`docs/research/M3-结论.md`）
- **M4 条件性视频桥接**：完成（V1–V4 全 PASS、47/47 测试；`src/exporters/video.js` 零依赖 exporter 侧桥接、ADR-0006、浏览器侧演示页；真实 MP4/WebM 编码为外部环境实测项；`docs/research/M4-结论.md`）

## 下一步

1. **npm 发布**（T3.1，已完成）：`evolve-compiler` 已发布并设为 `latest`（当前 `1.4.2`：14 文件 / 34.6 KB tarball / 95.8 KB 解包，零第三方依赖；以 `node tools/pack-check.mjs` 实测为准），`npx evolve-compiler build <ir> <out>` 从 registry 实测通过；CI 含 `tools/pack-check.mjs` 体检。注：`0.0.0-stage` 占位版**已 deprecate**，文案已改为「占位版本（仅用于首次发布授权），请使用 latest：npm i -g evolve-compiler」（2026-12-25 用当轮凭据改毕，未写盘；`npm view evolve-compiler@0.0.0-stage deprecated` 实测为该文案）。
2. **1.0 正式版定版**：已完成（tag `v1.0.0`）。三条判据（三个领域 Adapter + 真实浏览器验收 + `npx` 可安装可用）全部达成，T3.2 / T3.4 亦已补齐。
3. **真实视频录制**（T0.2，已完成 2026-12-25）：用 CDP 驱动 Edge headless（`Edg/159.0.4402.78`）执行 `recordVideo`，WebM（`video/webm;codecs=vp8`，110,010 B）与 MP4（`video/mp4;codecs=avc1.42001f`，24,966 B）均落盘于仓库外，97 帧 / 3200 ms，容器魔数与内部 box/EBML 结构完整（fMP4 形态）。证据见 `docs/research/T0.2-视频实测.md`。随后补测 `exportVideoWithWebCodecs` + mediabunny 1.66.8 注入链路：产出 MP4 71,902 B，mediabunny 解码读取器回读确认 97 packet / 3.2 s / `avc1.42c01e`（完整可解码），并顺带修复异步 `addVideoChunk` 未 await 的丢帧隐患。**至此 P0（T0.1–T0.4）及 MP4 条件性承诺的两条浏览器路径全部完成。** 独立解码器回读已补（FFmpeg 6.0，见 `docs/research/T0.2-视频实测.md` §7：帧数与浏览器回读一致）；尚未实测：真实剪辑软件对 fMP4 的导入兼容性。
4. **P2 表达力取舍**：颜色插值已按 ADR-0008 落地（schema v1.4，`examples/color-transition.json`）；剩余候选（图像单元 / 旋转 / 1:1 拓扑以外重写）缺的是真实需求依据而非能力，按 ROADMAP「先写 ADR 且必须有真实 Adapter 用到」推进。
5. **外部内容仓库侧**：已完成一次真实接入验收——table-diff v0.1.0 的 `--format json` 输出经外部 Adapter 转为 schema v1.2 IR，全链路门禁通过（18 units / 55 keys，toy 档 25353 B / 7611 B）；记录见 `docs/research/M2-外部Adapter接入.md`，Adapter 与夹具在外部目录，本仓库仍零领域代码。

## 已知边界与风险

- Shadow DOM 非完全隔离（`--*` / 全局 `@font-face`/`@keyframes` / `rem` 穿透），M0 显式兜底并实测。
- 字体度量跨 OS 差异不可消除 → 固定字体栈；跨 OS 像素一致**不作为生死线**（K2 已改为 FrameDesc 等价）。
- `mp4-muxer` 已弃用，MP4 后端用 `mediabunny`（exporter 侧宿主导出注入）、能力探测 + 降级；"MP4"为条件性承诺（ADR-0006）；`video.js` 不进单文件产物；MediaRecorder 与 mediabunny 注入两条路径均已在 Edge headless 实测通过并经容器回读（`docs/research/T0.2-视频实测.md`）；mediabunny 1.66 已无 `addVideoChunk`，须宿主写薄适配层；独立解码器（FFmpeg 6.0）回读三份视频帧数与浏览器回读一致（T0.2 §7），真实剪辑软件对 fMP4 的导入兼容性仍未实测。
- GIF 按 ADR-0005 改为条件性 exporter 侧后端（Node 无原生 Canvas 2D、零依赖位图字体不支持 CJK）；M3 默认交付静态 + SMIL 动画 SVG，部分静态渲染器不播放 SMIL 时以静态 SVG 兜底。
- 生态位为**部分重叠**：代码/git 赛道已有 gitlogue / diffreel，差异化在领域无关 IR + 表格/内存/协议 Adapter + 单文件可嵌入播放器。
- 表达力边界：v1.2 支持 1:1 keyed + 层级容器 + 连接线；v1.3 补 `rect` 任意 `w`/`h`；v1.4 补 `fill`/`stroke` 颜色插值；1:N/N:1 由 Adapter 侧显式身份交接；旋转仍属「有真实场景才做」的候选（ADR-0008 条件触发清单）。
- 体积优化：M3 按 `BUNDLE_THRESHOLD=100` 条件启用编码；v1.4 内核内联后 toy 档 gzip 8161–8390 B（硬预算 9216，余量 826–1055 B，未放宽预算），stress 档 14900 B（< M1 基线 15929 B）；`test_m2_bundle` 的余量断言随之由 ≥1KB 调为 ≥512B（见 `docs/research/M3-结论.md` 与 v1.4 变更记录）。
- CJK 锚点度量：`text.length * fontSize * 0.6 * s` 为等宽近似，全角字符会低估宽度（详见 `docs/research/M1-结论.md` 第 4 节）。

## 原则提醒

单一职责 · 零领域代码 · 产物零第三方运行时依赖 · 失败即不写入 · 产物即内核真跑结果 · 门禁须有可执行体
