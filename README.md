# evolve-compiler

<p align="center">
  <img src="docs/assets/readme-hero.svg" alt="由真实数据生成的浅色圆角演进动画代表帧" width="680">
</p>

**把两份表格 / 数据的前后差异，编译成约 25 KB 的单文件动画**——直接拖进 README、PR 或汇报里播放，不用录屏、不用装插件、零第三方运行时依赖。

**[▶ 在线 demo：点开即看](https://xyykmkefke.github.io/evolve-compiler/)** · [npm 包](https://www.npmjs.com/package/evolve-compiler) · [English](README.en.md)

[![ci](https://github.com/xyykmkefke/evolve-compiler/actions/workflows/ci.yml/badge.svg)](https://github.com/xyykmkefke/evolve-compiler/actions/workflows/ci.yml)
[![releases](https://img.shields.io/github/v/release/xyykmkefke/evolve-compiler?include_prereleases&label=release)](https://github.com/xyykmkefke/evolve-compiler/releases)
[![npm](https://img.shields.io/npm/v/evolve-compiler?label=npm)](https://www.npmjs.com/package/evolve-compiler)

## 30 秒跑起来

需要 Node ≥ 18 与 Python 3（都只用标准库），不用 clone 仓库：

```bash
npx evolve-compiler@1.5.0 init work
npx evolve-compiler@1.5.0 build work/my-first.json work/out --animated-svg
# -> work/out/my-first.html（双击即播）+ 静态 SVG + SMIL 动画 SVG
```

把它改成你的数据：打开 `my-first.json` 改 `text` 与 `t` 即可。你也可以先看现成的真实样例——[在线 demo](https://xyykmkefke.github.io/evolve-compiler/) 里有表格回归、内存堆、协议轨迹、归因报告等 11 个样例。

## 它解决什么问题

文本 diff 的信息全对，但它只给你**结果**，不给你**过程**：哪一格变了、哪一行删了、哪一行新来的。人讲清楚一次改动，靠的往往是手势和指哪说哪——`evolve-compiler` 把「指哪说哪」编译成能反复播放的东西：

| 你在看的真实场景 | 编译出来的效果 | 在线看 |
| --- | --- | --- |
| 表格前后回归（改一格 / 删一行 / 加一行） | 改动格跳焦点、删行淡出、加行淡入，其余压暗 0.35 | [table-regression](https://xyykmkefke.github.io/evolve-compiler/table-regression.html) |
| 内存堆快照演变 | 堆块按真实大小（w/h）伸缩、移动、生灭 | [memory-heap](https://xyykmkefke.github.io/evolve-compiler/memory-heap.html) |
| HTTP 协议轨迹 | 请求/响应按时间轴出现，状态色平滑过渡 | [protocol-trace](https://xyykmkefke.github.io/evolve-compiler/protocol-trace.html) |

它是「领域无关编译器 + 薄 Adapter」：工具只认一份 Keyed Frame Sequence IR（`v1.5`，含平移缩放、任意宽高、圆角 `r`、对齐 `align`、颜色插值、层级 `parent`、连接线 `link`、背景 `bg`），领域知识由几十行 Adapter 注入。**内部里程碑编号式的工程展示不是它的目的——上面那三行才是。**

> 状态：v1.5.0 · P0–P3 与 P2 颜色插值全部完成（120/120 测试、真实浏览器验收、CI 双 OS 全绿；MP4 为条件性承诺）· schema v1.5 · 本地优先 · 产物零第三方运行时依赖。开发里程碑细节见 `STATUS.md` 与 `docs/ROADMAP.md`。

## 一句话定位（技术向）

输入一份 **Keyed Frame Sequence（IR）**，经确定性帧内核 `renderFrame(ir, t) → FrameDesc` 求帧，再由薄发射器输出单文件 HTML（M0–M2）→ SVG（M3）→ MP4（M4，条件性）。

- **工具本身不认识任何领域**：不解析代码、不解析表格、不解析内存。
- **具体性由接入的 Adapter 注入**：代码 / 表格 / 内存 / 协议各自产出符合 `src/ir` schema 的 JSON。
- **产物可嵌入、可单步、可回放、零依赖**：打开即播，Shadow DOM 隔离，目标 `<30KB`。

## 为什么存在

"把看不见的变化过程演出来"是技术演示最抓人的形态，但现有工具要么锁死在代码/git 领域（Shiki Magic Move、gitlogue、Snappify），要么是重型渲染/编辑器（Lottie 创作端、Remotion、Manim、Motion Canvas）。**尚未被占位的窄交集**是「领域无关 IR + Adapter SDK + 零安装单文件互动 HTML」——不与该赛道头部正面竞争，差异化在表格/内存/协议/配置等尚无精致回放工具的领域（见 `docs/research/技术基线.md` 与 `无盲区尽调.md`）。

## 边界（单一职责）

| 做 | 不做 |
| --- | --- |
| 定义并校验 IR schema | 解析具体语言 / 格式 |
| `renderFrame(ir, t)` 确定性帧内核 | 内置业务样例数据 |
| keyed 对齐插值 / 聚焦压暗 / 时间轴回放 | 在线编辑器、账号、模板库 |
| 多后端导出（HTML 优先） | 托管、CI 流水线服务 |

## 架构

```
内容仓库 + 薄 Adapter ──IR──▶ [ ir/ → core/ → exporters/ ] ──▶ 产物
                                       │
                                    player/（嵌入运行时）
```

- `src/ir` — Keyed Frame Sequence schema（v1.5）与校验器（唯一契约）
- `src/core` — `renderFrame(ir, t) → FrameDesc` 纯函数帧内核 + keyed 插值 / 聚焦（不直接画像素）
- `src/exporters` — `paintCanvas` / `paintSVG` 等薄发射器，消费同一 `FrameDesc`
- `src/player` — 可嵌入 `<script>` 运行时，只带 IR 数据

## 快速开始

```bash
python scripts/check-ir.py examples/hello-world.json          # IR 校验（v1.5 兼容 v1.1–v1.4）
node scripts/build.js examples/handover.json examples/out --animated-svg  # HTML + 静态 SVG + SMIL 动画 SVG
python scripts/check-artifact.py examples/out/handover.html
python -m unittest discover -s tests -v                       # M0–M4 全量测试（120 项）
```

安装为 CLI（需 Node ≥ 18 与 Python 3，均仅用标准库；`npm pack --dry-run` 16 文件，体积以 `npm run pack-check` 实测为准）：

```bash
npx evolve-compiler@1.5.0 build examples/hello-world.json out --animated-svg  # 直接从 npm 运行
npm install -g evolve-compiler                         # 或全局安装
evolve-compiler build examples/hello-world.json out --animated-svg
evolve-compiler check examples/hello-world.json
evolve-compiler init my-work                           # 写一份最小 my-first.json 模板
evolve-compiler frames examples/hello-world.json --at 0,500,1000 --json   # 帧回喂：FrameDesc → JSON
npm run pack-check                                     # 包体检：白名单 / 体积 / 零依赖
```

给人和 AI agent 的入口：[llms.txt](llms.txt)（一页索引：schema 在哪、命令与退出码、边界）·
[.agents/skills/evolve-compiler/SKILL.md](.agents/skills/evolve-compiler/SKILL.md)（skill 式分步指南）·
[README.en.md](README.en.md)（English）。

### 写你自己的第一份动画（5 分钟）

把下面这段存成 `my-first.json` —— 一个方块从 20px 长到 80px、颜色由蓝渐变到绿，下方说明文字跟着右移并换词：

```json
{
  "v": 1, "w": 480, "h": 220, "fps": 30, "dur": 1200,
  "ease": [{ "id": "eio", "type": "cubic-bezier", "args": [0.42, 0, 0.58, 1] }],
  "styles": [
    { "id": "box", "fill": "#1f6feb", "fontFamily": "monospace", "fontSize": 14 },
    { "id": "cap", "fill": "#e6e6e6", "fontFamily": "monospace", "fontSize": 14 }
  ],
  "units": [
    { "id": "u_box", "kind": "rect" },
    { "id": "u_cap", "kind": "text" }
  ],
  "keys": [
    { "id": "u_box", "t": 0,    "x": 60,  "y": 100, "w": 20, "h": 20, "a": 1, "s": 1, "fill": "#1f6feb", "st": "box", "e": "eio" },
    { "id": "u_box", "t": 1200, "x": 360, "y": 100, "w": 80, "h": 20, "a": 1, "s": 1, "fill": "#3fb950" },
    { "id": "u_cap", "t": 0,    "x": 60,  "y": 140, "a": 1, "s": 1, "st": "cap", "text": "start", "e": "eio" },
    { "id": "u_cap", "t": 1200, "x": 360, "y": 140, "a": 1, "s": 1, "st": "cap", "text": "done" }
  ]
}
```

```bash
npx evolve-compiler@1.5.0 build my-first.json out --animated-svg
# -> out/my-first.html（单文件，双击即播）· my-first.svg（t=0 静态帧）· my-first.anim.svg（SMIL 动画 SVG）
```

读法：`units` 声明稳定身份（`rect` / `text` / `link`），`keys` 是每个 id 的稀疏关键帧（`t` 为 ms、同 id 严格递增；缺省属性继承上一关键帧），`styles` 是共享样式表，`ease` 是共享缓动；`w`/`h` 与 `fill`/`stroke` 要在 Key 上声明才参与插值。全部字段与语义见 [src/ir/schema.md](src/ir/schema.md)，更多真实样例见 `examples/`。

### 作为 GitHub Action 使用（T3.2）

仓库内置 composite Action `.github/actions/evolve-build`，输入 IR、输出产物，退出码按 **pass(0) / warn(1) / block(2)** 三态：

```yaml
- uses: actions/checkout@v4
- uses: actions/setup-node@v4
  with: { node-version: "20" }
- uses: actions/setup-python@v5
  with: { python-version: "3.11" }
- id: build
  continue-on-error: true          # warn(1)/block(2) 不立即终止，便于读取 status 分支处理
  uses: xyykmkefke/evolve-compiler/.github/actions/evolve-build@v1.5.0
  with:
    ir: examples/hello-world.json
    out: dist
    tier: toy                       # 或 stress
    animated-svg: "true"
- name: 按状态分支
  shell: bash
  run: |
    case "${{ steps.build.outputs.status }}" in
      pass)  echo "通过：${{ steps.build.outputs.html }}" ;;
      warn)  echo "::warning::产物已生成但超体积预算：${{ steps.build.outputs.html }}" ;;
      block) echo "::error::IR 非法，未写入任何产物"; exit 2 ;;
    esac
```

- **pass(0)**：IR 合法、产物生成且通过体积与隔离门禁
- **warn(1)**：IR 合法、产物已生成，但未过体积预算（可用但超标）
- **block(2)**：IR 非法或构建失败，拒绝写入任何产物

输出：`status`、`exit-code`、`html`、`static-svg`、`animated-svg`。本仓库 `ci.yml` 的 `action-smoke` job 会在每次提交真实验证这三态。

### Demo：把「归因过程」编译成动画

`examples/out/va-attribution.html` 把一份真实的视觉差异归因报告（visual-assert v1.0.0-rc.1，9 个区域 / 三类归因 / 判定 pass）编译成 3.2 秒的演进动画：差异先以灰色出现，再按 aa → font → drift 逐类落定，焦点随之迁移，最后给出结论。映射规则与数据来源见 [docs/demo-visual-assert-归因动画.md](docs/demo-visual-assert-归因动画.md)。
另有三个领域 Adapter 的实证：内存堆快照（深层 `parent` + 指针 `link`，`examples/out/memory-heap.html`）、协议轨迹（状态色 + 时序，`examples/out/protocol-trace.html`）、表格回归（v1.3 `rect` 宽高画网格，`examples/out/table-regression.html`）；规则分别见 `docs/adapter-memory.md`、`docs/adapter-protocol.md`、`docs/adapter-table.md`。

`examples/out/memory-heap.html` 把一次**真实的 Python 堆快照**（12 个对象 / 2.0 KB，真实 `id()` 地址与 `sys.getsizeof` 字节数）编译成 3.6 秒演进动画：对象先以灰色出现，再按容器层级逐层展开，引用边（共享引用 + 环）逐条画出，焦点收束到最大的 `shared` 对象，最后给出 `heap: 12 objects / 1.96 KB`。映射规则与能力缺口见 [docs/adapter-memory.md](docs/adapter-memory.md)。

`examples/out/protocol-trace.html` 把一段**真实运行的 HTTP 轨迹**（3 条连接 / 6 个请求，含一次 302 重定向、一次 404、一次 433ms 慢响应；真实时间戳、状态码、耗时）编译成 3.5 秒演进动画：连接按行出现，事件沿时间轴逐条点亮，302 跳转边画出，404 触发焦点高亮压暗其余连接，最后给出 `6 events · 3 conns · 1 redirect · 1 error`。数据来源与 sha256、映射规则、能力缺口见 [docs/adapter-protocol.md](docs/adapter-protocol.md)。

`examples/out/color-transition.html` 演示 v1.4 的 **Key 级颜色插值**（ADR-0008）：`fill`/`stroke` 在相邻关键帧间按 sRGB 通道线性插值，主色块从 active 蓝（`#1f6feb`）经 warn 橙（`#d29922`）平滑过渡到 healthy 绿（`#3fb950`），供协议/表格类 Adapter 表达「状态渐变」而非突变；旧 IR 未声明该属性时恒走离散样式色，逐帧兼容 v1.3。

真实浏览器验收：`node scripts/browser-verify.mjs`（自动找 Edge/Chrome，零 npm 依赖），结果与证据见 [docs/browser-verification.md](docs/browser-verification.md)；规模与性能上限见 [docs/scale-and-performance.md](docs/scale-and-performance.md)；测试策略见 [docs/test-policy.md](docs/test-policy.md)。

全部样例的索引页见 [examples/out/index.html](examples/out/index.html)（`node scripts/build-index.mjs` 从 `examples/` 自动生成，含首帧缩略图与交互版/动画版链接；体积与求帧测量见 [docs/analyze.md](docs/analyze.md)）。

Adapter 接入契约见 `docs/adapter-contract.md`（入门：[docs/adapter-hello-world.md](docs/adapter-hello-world.md)、美学规范：[docs/design-system.md](docs/design-system.md)、外部语料投稿：[docs/adapter-submit.md](docs/adapter-submit.md)、一致性体检：`node scripts/adapter-conformance.mjs <ir.json>`）；GIF / 视频条件性裁决见 `docs/decisions/0005-gif-backend.md`、`0006-video-export.md`；浏览器侧视频导出演示见 `examples/m4-export-demo.html`；**要把视频交给剪辑软件（剪映 / DaVinci / Premiere），请走 WebCodecs + mediabunny 那条路径**（本仓库已用 必剪 3.3.9 实测通过：导入 → 预览 → 上轨 → 导出，见 T0.2 §8.1）——它产的是标准非分片 MP4（`moov` 在前），而 `recordVideo` 那条是 fMP4（含 `moof`）；不确定时用 `node scripts/verify-decode-ffmpeg.mjs --file <mp4> --import-ready` 查一下，细节与兜底（FFmpeg `-c copy -movflags +faststart` 零重编码重封装）见 `docs/research/T0.2-视频实测.md` §8；M0–M4 实测结论见 `docs/research/M0-结论.md` ~ `M4-结论.md`，验证规格见 `docs/M0-验证.md` ~ `M4-验证.md`。

## 开发流程

见 [CONTRIBUTING.md](./CONTRIBUTING.md)。架构决策见 `docs/decisions/`，里程碑见 `docs/M0-验证.md` 与 [STATUS.md](./STATUS.md)。

## 技术基线与尽调

四路独立调研（开源项目 / 论文 / 技术可行性 / 生态位）见 `docs/research/技术基线.md`；四路**对抗性复核**挖出的 5 个致命前提错误、6 处事实误引与生态位结论订正，见 `docs/research/无盲区尽调.md`（本仓库 v1.1 已据此修订）。

同行机制层学习（diffreel / gitlogue / popkorn / shiki-magic-move 等 11 个项目的当日核验）见 `docs/research/同行学习.md`：学到 5 条、明确不学的 3 条；3 条候选已全部落实（DPR-aware canvas `scripts/verify-dpr.mjs`、Adapter 侧 `stepPlan`、外部语料回归 `tests/test_external_corpus.py`）。

## License

MIT
