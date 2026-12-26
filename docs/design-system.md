# 设计系统（Adapter 侧美学规范）

> 给 Adapter 作者的一页规范：调色板、字号、间距、焦点语义、缓动与时长。
> **不改 core、不加原语**：这里全部是「怎么用好现有原语（`text` / `rect` / `link`）」的约定。
> 可执行形式见 `src/adapter/kit.js` 的 `tokens` 与 `stagger`（adapter 层，不是内核）。

## 1. 视觉定位与原则

深色为底、等宽字体、直角几何、焦点压暗——是**工程仪表盘美学**，刻意换来四件事：

| 原则 | 含义 | 不要做的事 |
| --- | --- | --- |
| 确定性 | 无外部字体、无滤镜、无阴影、无渐变填充 | 不引宿主字体/主题；不依赖 CSS 变量 |
| 隔离 | 产物在 closed Shadow DOM 内，`:host{all:initial}` | 不假设宿主背景色，画布底板固定 `#0d1117` |
| 轻量 | 单文件 HTML 压进 toy 档（raw ≤ 30720 B / gzip ≤ 9216 B） | 不靠堆单元/堆关键帧做装饰 |
| 层级靠焦点 | 唯一压暗由 core 依 `focus` 推导（`DIM_FACTOR = 0.35`） | **不用 `a` 手模拟压暗** |

## 2. 调色板（`kit.tokens.palette`）

深色底取自 GitHub Dark；语义色与实测 demo 一致：

| 名称 | 值 | 用途 |
| --- | --- | --- |
| `bg` | `#0d1117` | 画布底板（`paintSVG` 固定底板同色） |
| `panel` | `#161b22` | 轨道/卡片底 |
| `border` | `#30363d` | 分隔线、轴线、描边 |
| `fg` | `#c9d1d9` | 正文 |
| `muted` | `#8b949e` | 次要文字、非焦点文字 |
| `accent` | `#58a6ff` | 主强调（蓝） |
| `info` | `#79c0ff` | 次强调（浅蓝） |
| `warn` | `#d29922` | 警告/过渡态（琥珀） |
| `ok` | `#3fb950` | 成功/终态（绿） |
| `danger` | `#f85149` | 错误（红） |
| `purple` | `#a371f7` | 第三分类（紫） |

约定：**同屏语义色 ≤ 3 种**；状态过渡用 v1.4 颜色插值（`Key` 级 `fill` 在相邻关键帧间 sRGB 线性插值），见 `examples/out/color-transition.html`。不要用颜色单独承载信息——颜色要配文字或形状冗余（色盲友好）。

## 3. 字号阶梯（`kit.tokens.fontSize`）

固定等宽字体栈 `monospace`（跨平台一致）。阶梯：

| 名称 | px | 用途 |
| --- | ---: | --- |
| `xs` | 11 | 脚注、轴标签 |
| `sm` | 12 | 次要说明、行内注释 |
| `md` | 13 | 正文默认 |
| `lg` | 14 | 标题下方小标题 |
| `xl` | 17 | 页面标题 |
| `xxl` | 20 | 封面大标题（少用） |

**行高经验值**：多行文本用 `fontSize + 10 ~ 12px` 行距（12px 字号 → 22~24px 行距）。

## 4. 间距与栅格（`kit.tokens.space`）

4px 基准网格：`[4, 8, 12, 16, 24, 32]`。画布安全边距建议 `24` 或 `32`；同组元素间距 `8`/`12`；区块之间 `16`/`24`。

## 5. 焦点与透明度语义

- `a` 是**可见性**：`0→1` 淡入（enter）、`1→0` 淡出（exit）。
- `focus` 是**焦点**：非焦点单元整体压暗到 `0.35`（由 core 唯一推导，`FrameDesc.opacity = a × (focus ? 1 : 0.35)`）。
- 父链合成：有效 `focus = 自身 && 全部祖先`，有效 `a = 沿父链乘积`；父 `a=0` 则子不可见。
- 结论：**「消失」用 `a`，「退后」用 `focus`**；同一时刻建议只有一个焦点组（避免观众找不到重点）。

## 6. 缓动预设与时长阶梯

`kit.tokens.easing` 每项都是可直接放进 `ir.ease` 的对象（带 `id`）：

| id | 曲线 | 用在 |
| --- | --- | --- |
| `linear` | `linear` | 进度条、时间轴推进 |
| `enter` | `cubic-bezier(0, 0, 0.2, 1)` | 元素入场（减速落定） |
| `exit` | `cubic-bezier(0.4, 0, 1, 1)` | 元素退场（加速离开） |
| `standard` | `cubic-bezier(0.2, 0, 0, 1)` | 位置/尺寸迁移 |
| `soft` | `cubic-bezier(0.22, 0.61, 0.36, 1)` | 柔和强调（与样例一致） |

时长阶梯（`kit.tokens.duration`，ms）：`quick 160` / `normal 240` / `slow 400` / `hold 1000`（`stepPlan` 缺省 `transition=400`、`hold=1000`）。

**错峰（stagger）**：同组元素依次入场用 `kit.stagger(n, { interval, start })` 生成起始时刻数组（默认间隔 60ms），避免整屏同时弹出。

## 7. 排版约定

- **只有左对齐**（当前原语没有 `align`）：居中标题用 `x = (w - text.length × fontSize × 0.6) / 2` 手算；右对齐数字同理用 `x = rightX - 估算宽`。
- **宽度是估算**：文本宽 ≈ `text.length × fontSize × 0.6`（确定性，不读宿主字形）。**中文全角实际约 1.0**，中文列宽要按 `1.0` 预留，否则会挤（`docs/adapter-table.md` 已记此缺口）。
- 文本在 canvas 用 `textBaseline='top'`、在 SVG 用基线补偿 `y + fontSize`，两后端已对齐；Adapter 只需给左上角坐标。

## 8. 反模式（不要做）

1. 用 `a` 模拟压暗、或用 `focus` 模拟消失——语义会乱，且 `opacity` 由 core 唯一推导。
2. 靠宿主 CSS / 外部字体 / 外部图片做视觉效果——破坏隔离与确定性。
3. 期望阴影、模糊、渐变填充、圆角——当前原语没有（圆角与对齐属 schema 扩展，需 ADR，见 ROADMAP §8.2 触发线）。
4. 把整屏每个字都拆成独立单元——体积会迅速超 toy 档；按 `docs/adapter-contract.md` 的粒度约定合并静态文本。

## 9. 落地检查清单

- [ ] 颜色全部来自 `kit.tokens.palette`（或与之一致的语义色），同屏语义色 ≤ 3
- [ ] 字号取自阶梯，行距 ≥ 字号 + 10
- [ ] 边距与间距是 4 的倍数
- [ ] 焦点同一时刻只有一组；消失用 `a`、退后用 `focus`
- [ ] 同组入场用 `stagger` 错峰；过渡用 `easing` 预设
- [ ] 中文文本按 `1.0 × fontSize` 预留宽度
- [ ] `python scripts/check-ir.py`、`node scripts/build.js`、`python scripts/check-artifact.py --tier toy` 全过

## 10. 参考样例

- 状态渐变（v1.4 颜色插值）：`examples/out/color-transition.html`
- 归因过程（焦点迁移 + 压暗）：`examples/out/va-attribution.html`
- 表格回归（v1.3 任意宽高 rect）：`examples/out/table-regression.html`
- 全部样例索引：`examples/out/index.html`
