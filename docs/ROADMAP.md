# ROADMAP · 长程方案

> 更新：2026-12-25 · 基线：`v1.4.3`（schema v1.4，98/98 测试，npm 已发布，CI 全绿）
> 原则：**先证伪再扩容**。每个阶段能用一句可证伪的话判定成败；做不动就停，不硬撑。

## 0. 现在的真实位置

编译器侧已闭环：IR → 确定性帧内核 → 三种零依赖后端（HTML / 静态 SVG / SMIL 动画 SVG）+ 视频条件性桥接 + Adapter SDK + 字典 delta 编码，98 项测试、六项门禁（`CONTRIBUTING.md` §2）。

已有真实输入：`table-diff`（表格前后状态）、`visual-assert`（差异归因过程），以及 P1 三个领域 Adapter（内存堆 / 协议轨迹 / 表格回归，core 零改动）。

**位置判断**：代码不是瓶颈，下面三件事才是风险。

| 风险 | 现状 | 为什么危险 |
| --- | --- | --- |
| **视频跨播放器兼容性** | MediaRecorder 与 mediabunny 注入两条路径均已真实编码并通过容器回读（T0.2）；独立解码器 FFmpeg 6.0 完整解码三份落盘视频，帧数 96/93/97 与浏览器回读一致（T0.2 §7）；两条 MP4 的容器形态不同——recordVideo 是 fMP4、WebCodecs+mediabunny 是非分片 faststart MP4（T0.2 §8） | 真实剪辑软件：**必剪 3.3.9 已实测通过**（WebCodecs+mediabunny 非分片 MP4：导入→预览→上轨→导出 100%，导出物 3.20 s / 96 帧，T0.2 §8.1）；Premiere / DaVinci / 剪映 仍未实测（本机无这三家）；风险主要在 MediaRecorder 路径的 fMP4（必剪上未测），交剪辑软件建议走 WebCodecs 路径，fMP4 可用 FFmpeg `-c copy` 重封装兜底 |
| **生态与分发深度** | npm `evolve-compiler@1.4.3` 已发布（latest），composite Action 已落地并由 CI `action-smoke` 实跑，但无第三方真实使用 | 分发渠道已打通，生态仍待增长（P4 止损判据：6 个月无第三方使用则降级为个人工具箱） |
| **表达力按需未定** | 颜色插值已按 ADR-0008 落地（schema v1.4）；图像单元 / 1:N 重写 / 旋转仍无真实需求依据，按 ADR-0008 条件触发清单等待 | 不该为能力而能力，须先有真实 Adapter 用到再写 ADR |

## 1. P0 · 硬化：把"stub 里成立"变成"真跑过"（**T0.1–T0.4 全部完成 2026-12-25**）

**周期**：1–2 个工作日 · **tag**：`v0.7.0`（T0.2 于 v1.0.0 后补测通过）
> 结果：浏览器 9/9（抓两个真 bug）、fuzz 合法/非法各 120 例（抓校验器漏洞）、1 万 keys 实测（p99 12.3 ms；单文件上限约 2000 keys），**T0.2 真实视频编码实测 PASS（WebM 110,010 B / MP4 24,966 B 均落盘，容器结构完整）**。证据见 `docs/browser-verification.md`、`docs/scale-and-performance.md`、`docs/test-policy.md`、`docs/research/T0.2-视频实测.md`。

| # | 任务 | 判据（可证伪） | 状态 |
| --- | --- | --- | --- |
| T0.1 | 真实浏览器验收：用 Playwright 打开 `examples/out/*.html`，逐项验证 SMIL 帧推进、同页两个产物的时间轴互不串扰、注入 `--var`/`rem`/全局 `@font-face` 后画面不变、`t=0` 帧与静态 SVG 一致 | 产出 `docs/browser-verification.md`，含逐项截图与控制台无错；任一项不过则修代码而非改判据 | ✅ 9/9（Edge headless；SMIL 在虚拟时钟下不推进，改为结构+首帧验证并标注需人工确认） |
| T0.2 | 真实视频编码：浏览器里用 `recordVideo` 录一段 WebM，验证探测→录制→blob 落盘全链路 | 仓库外产出可播放的 `.webm`（附时长/体积/frames 数）；记录浏览器与版本 | ✅ Edge headless（`Edg/159.0.4402.78`）CDP 实测：WebM（VP8，110,010 B）与 MP4（`avc1.42001f`，24,966 B）均落盘于仓库外，97 帧 / 3200 ms，容器结构完整；见 `docs/research/T0.2-视频实测.md` |
| T0.3 | 测试治理：列出所有"绑定易变常量"的断言（整帧哈希、±N 字节），定规：**断言只锁契约，不锁快照** | `docs/test-policy.md` + 全量测试仍绿；新增兼容字段时无需改测试 | ✅ |
| T0.4 | 真实规模实测：构造 1 万 keys 的 IR，测求帧耗时与产物体积 | 记录 P50/P99 求帧耗时、产物 gzip；若超 stress 预算则给出真实分档依据 | ✅（`analyze.mjs --synthetic` 可复现 2000 / 10000 keys 两行；浏览器端绘制耗时由 `bench-paint.mjs` 补测，见 `docs/scale-and-performance.md`） |

**止损**：若 T0.1 发现 Shadow DOM 隔离在真实浏览器确实漏（如全局 `@font-face` 穿透），按 ADR-0003 的 iframe 兜底方案实现，而不是把风险写成"已知边界"了事。

## 2. P1 · 通用性证明：三个领域共用一个 IR（**已完成 2026-12-25，随 `v0.7.0` 发布**）

**周期**：1–2 周 · **tag**：`v0.7.0`（原计划 `v0.8.0`）

目标：让「领域无关」从口号变成三个可运行的真实 Adapter，且**不修改 core**。

| # | Adapter | 要验证的表达力 | 真实数据来源 |
| --- | --- | --- | --- |
| T1.1 | 内存/堆快照 | 深层 `parent` 链（≥4 层）、指针用 `link`、节点生长（v1.3 `w`/`h` 插值） | 任意语言的对象图 dump（如 `json.dumps` 的引用结构或 pprof） |
| T1.2 | 协议/状态机轨迹 | 时序强（逐事件推进）、同实体多次迁移复用同一 id、状态色离散切换 | 抓包/日志（HTTP 请求流水、TCP 状态迁移） |
| T1.3 | 表格回归 | v1.3 rect 宽高重做 `table-diff` demo，对比升级前后体积与可读性 | 已有 `orders-old/new.csv` 夹具 |

**判据**：

- 三个 Adapter 全部产出通过 `check-ir.py` 的 IR，且 `git diff src/core` 为空（core 一行未改）；
- 每个 Adapter 有可复现命令与真实数据来源（sha256）；
- 任意两个 Adapter 的 IR 可被同一份 `renderFrame` + 同一套后端消费。

**若失败**：说明 IR 抽象不够通用 → 先写 ADR 讨论模型问题，**不要在 core 里加领域特例**。

## 3. P2 · 表达力补齐：按需，不为能力而能力

**周期**：按需 · **规则**：**先写 ADR，且必须有真实 Adapter 用到，否则不做** · **裁决见 [ADR-0008](decisions/0008-p2-expressiveness.md)（2026-12-25）**

> 基于三个真实 Adapter 的自述缺口裁决：**仅颜色插值采纳**（协议 + 表格两个 Adapter 点名，低代价、兼容扩展 v1.4），图像单元 / 1:N / 旋转形变 / 自动布局类均因无真实触发或属 Adapter 职责而不做，并留下条件触发清单。**采纳项已实现并发布（2026-12-25，v1.4.0）**：`Key` 级 `fill`/`stroke` sRGB 插值、`examples/color-transition.json`、7 项 v1.4 单测，旧 IR 逐帧兼容 v1.3。

| 候选 | 触发条件 | 代价 |
| --- | --- | --- |
| 图像单元（原图作背景） | 归因/对比类 demo 需要"原图 + 标注层"叠画 | 中（涉及 base64 内联、体积预算） |
| 颜色插值 | 表格行状态需要渐变而非突变 | 低 |
| 1:N/N:1 拓扑重写 | P1 的 Adapter 证明身份交接表达不自然 | 高（要动 core 的 keyed 模型） |
| 旋转 / 路径形变 | 只有出现"必须旋转"的真实场景才做 | 高 |

**明确不做**（写进 ADR 的反面清单）：在线编辑器、账号体系、模板市场、托管服务、CI SaaS。这些会把编译器变成平台，与"单一职责"冲突。

## 4. P3 · 分发与可用性：让陌生人 5 分钟用上（**T3.1–T3.4 已全部完成 2026-12-25**）

**周期**：2–3 周 · **tag**：`v1.0.0` 候选

| # | 任务 | 判据 | 状态 |
| --- | --- | --- | --- |
| T3.1 | npm 包（`bin` + `files` 白名单 + `pack-check` 体检，语料不入包） | `npm pack --dry-run` ≤ 30 文件 / ≤ 2 MB；`npx evolve-compiler build <ir> <out>` 可用 | ✅ `evolve-compiler@1.4.3` 已发布为 latest，14 文件 / 35.3 KB tarball / 98.1 KB 解包（以 `tools/pack-check.mjs` 实测为准），`npx` 实测通过 |
| T3.2 | GitHub Action（composite，输入 IR、输出产物，退出码按 pass/warn/block） | 在真实 workflow 里跑通一次并留 run 链接 | ✅ `.github/actions/evolve-build`，CI `action-smoke` 三态全过，run https://github.com/xyykmkefke/evolve-compiler/actions/runs/51727929966 |
| T3.3 | 示例索引页（一个 HTML 列出全部 demo，直接点开播放） | 页面本身由本项目编译产出（自己吃自己的狗粮） | ✅ `examples/out/index.html` |
| T3.4 | 传播资产：README 顶部一段自动播放动画 | 用真实产物生成，不用外部截图 | ✅ README 顶部循环 SMIL banner，由真实产物 `examples/out/va-attribution.anim.svg` 重排生成；CDP 真实时间截图实测推进 |

**判据**：一个没读过代码的人，从 README 到跑出自己的一份动画 ≤ 5 分钟（用文档里的命令计时实测）。
> 2026-12-25 18:25 走查：README 原先只给了仓库内 `examples/*.json` 的命令，没有可直接抄的最小 IR——新手得先自己摸 schema 才写得出「自己的动画」。已补「写你自己的第一份动画（5 分钟）」小节（一段 4 key 的最小 IR + 一条 `npx evolve-compiler@1.4.3 build` 命令；走查当时为 @1.4.2）。从 README 片段到产出 `out/my-first.html`：npx（热缓存）1.7 s、本地脚本 0.22 s——**耗时远小于 5 分钟**；但走查人是作者本人、非盲测新手，只证明「文档路径可零门槛走通」，不替代真新手测试；计时不含首次从 registry 拉 npx 包的时间。v1.4.3 重建同一片段：raw 22213 / gzip 7926，仍过 toy 门禁。

## 5. P4 · 可持续（长期，不设期限）

- **判据文化**：每次改判定/预算都要留 A/B 数据与真实 gzip，禁止"看起来更快"。
- **版本策略**：兼容扩展走 `v1.x` + `v` 字段保持 `1`；破坏性变更升 `v2` 并给迁移脚本。
- **止损条件（诚实）**：若 6 个月内仍无第三方真实使用，**降级为个人工具箱**——停止生态投入（npm/Action/索引页），只维护现有 demo 与门禁。工具本身仍然有用，不必假装它是产品。
- **单点维护对策**：文档即状态（STATUS/各里程碑结论/ADR），判据全部可执行，避免知识只在脑子里。

## 6. 阶段依赖与时间量级

```
P0 硬化（1–2 天）
  └─> P1 通用性（1–2 周）──┐
        └─> P2 表达力（按需）├─> P3 分发（2–3 周）─> v1.0.0
P0 的浏览器结论 ────────────┘
P4 贯穿始终（判据文化 + 止损）
```

- `v1.0.0` 的判据（三条同时成立）：**三个领域 Adapter + 真实浏览器验收通过 + `npx` 可安装可用**。
- 不设虚假的日期承诺；只给量级，因为单人项目的时间不可控。

## 7. 一页速查：现在该做什么

> `v1.0.0` 已发布：三条 1.0 判据、P3 全部四项、P0 全部四项（含 T0.2 真实视频编码与 mediabunny WebCodecs 注入链路）均已达成；`v1.4.0` 追加 P2 颜色插值（ADR-0008）；`v1.4.1`/`v1.4.2` 为文档/守卫修正版（代码行为不变）。剩余可选项：P2 其余候选（需真实需求触发，见 ADR-0008 条件触发清单）、真实剪辑软件对 fMP4 的导入兼容性实测（独立解码器回读已补，T0.2 §7）。
