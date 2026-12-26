# Keyed Frame Sequence IR · Schema v1.5

> 唯一契约。所有 Adapter 产出符合本 schema 的 JSON；`src/core` 只消费本结构。
> v1.1 修订（2026-12-24）：依据 `docs/research/无盲区尽调.md` 修复自洽性漏洞（F3 / A2 / A3）。
> v1.2 兼容修订（2026-12-24）：顶层 `v` 仍为 `1`，新增 `parent` 层级与 `link` 连接单元，落地 ADR-0004；v1.1 已成立的 M0 结论与语义全部保持。
> v1.3 兼容修订（2026-12-25）：顶层 `v` 仍为 `1`，`rect` 单元可通过 Key 的可选 `w` / `h` 指定任意宽高（可插值）；未声明时逐字段退化为 v1.2 的 `8 * s`。v1.0~v1.2 的 IR 与 FrameDesc 旧字段语义全部保持。
> v1.4 兼容修订（2026-12-25，ADR-0008）：顶层 `v` 仍为 `1`，Key 新增可选 `fill` / `stroke` 颜色（`#RGB` / `#RRGGBB`，不带 alpha），sRGB 通道线性插值；未声明时回退离散样式色。v1.0~v1.3 的 IR 与 FrameDesc 逐字段保持。
> v1.5 兼容修订（2026-12-26，ADR-0009）：顶层 `v` 仍为 `1`，新增顶层可选 `bg`（画布背景色）、Key 级 `r`（rect 圆角半径，可插值）与 `align`（text 水平对齐，离散）；旧 IR 的 FrameDesc 除新增字段外逐字段保持。

## 顶层

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `v` | int | schema 版本，当前 `1`（v1.2~v1.5 均为兼容修订） |
| `w`, `h` | int | 画布宽高（px） |
| `fps` | int | 帧率（导出用） |
| `dur` | number | 总时长（**ms**） |
| `bg` | string? | **（v1.5 新增）** 画布背景色（`#RGB` 或 `#RRGGBB`，不带 alpha），缺省 `#0d1117`；决定 HTML canvas / 静态 SVG / SMIL 动画 SVG 的底板色 |
| `ease` | Ease[] | 共享缓动表，`id` 被 `keys[].e` 引用 |
| `styles` | Style[] | 共享样式表，`id` 被 `keys[].st` 引用（v1.1 新增，修复 F3） |
| `units` | Unit[] | keyed 实体集合（含层级与连接单元），`id` 稳定 |
| `keys` | Key[] | 稀疏关键帧，按 `(id, t)` 组织 |

## Ease

`{ id, type: "cubic-bezier" | "linear" | "step", args?: number[] }`

## Style（v1.1 新增）

`{ id, fill, fontFamily?, fontSize?, stroke?, strokeWidth? }`

- `fontFamily` 缺省取全局固定字体栈（见 ADR-0002 的确定性约束）；核心不依赖宿主字体。
- 样式按 `keys[].st` 引用，v1.1 仅支持离散切换；v1.2 仍为离散切换（颜色/字号插值推迟 M2，见 ADR-0004）。

## Unit（只保留不可变身份与拓扑声明）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 稳定 key，相邻帧同实体必须同 id（唯一） |
| `kind` | `"text"` \| `"rect"` \| `"link"` | 单元类型（v1.2 新增 `link`；1:N 拓扑重写见表达力边界） |
| `parent` | string? | 父 Unit.id，必须引用存在且 `kind != "link"` 的单元；禁自引用与环（v1.2 新增） |
| `from`, `to` | string（仅 `kind="link"`） | 连接起止端点，必须引用存在且 `kind != "link"` 的非空 Unit.id（v1.2 新增） |
| `fromAnchor`, `toAnchor` | `"center"` \| `"top"` \| `"bottom"` \| `"left"` \| `"right"`（仅 `kind="link"`） | 端点锚点，默认 `center`（v1.2 新增） |
| `arrow` | bool（仅 `kind="link"`） | 是否绘制箭头，默认 `false`（v1.2 新增） |

> v1.1 将 `text`/`focus`/`z`/`style` 从 Unit 下沉到 Key，使文本变更、焦点迁移、层级变化可随时间表达（修复 F3）。
> v1.2 的 `parent` / `from` / `to` / `fromAnchor` / `toAnchor` / `arrow` 均为不可变拓扑声明，仍不允许把可变属性放回 Unit。

## Key（每关键帧的增量属性）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 引用的 Unit.id |
| `t` | number | 时间戳（**ms**），同一 id 内严格递增，落在 `[0, dur]` |
| `x`, `y` | number? | 位置（px）；子单元相对父单元；缺省继承前帧，首帧缺省取 `0`；**link 禁用** |
| `a` | number? | **可见性** `[0,1]`：`0→1` 淡入（enter），`1→0` 淡出（exit）。**仅表可见性，不承担压暗**（修复 A2） |
| `s` | number? | 缩放，默认 `1`；**link 禁用** |
| `w`, `h` | number? | **（v1.3 新增）** 该帧矩形的宽 / 高（**px**，`> 0`），可随时间插值。**仅 `kind="rect"` 允许**，`text` / `link` 出现即校验失败；缺省继承前帧，首帧缺省退化 `8 * s` |
| `fill`, `stroke` | string? | **（v1.4 新增）** 该帧的填充 / 描边颜色（`#RGB` 或 `#RRGGBB`，**不带 alpha**），可随时间做 sRGB 通道线性插值；任意单元可用（含 `link`）。缺省继承前帧，首帧缺省为 `null`（回退离散 `st` 样式色） |
| `focus` | bool? | 是否焦点；**压暗唯一由 core 依 focus 推导**（非焦点整体压暗系数），禁止用 `a` 手模拟 |
| `z` | int? | 绘制层级，默认 `0` |
| `st` | string? | 引用的 `styles[].id`，离散切换 |
| `r` | number? | **（v1.5 新增）** 矩形圆角半径（**px**，`>= 0`），可随时间插值；**仅 `kind="rect"` 允许**；缺省继承前帧，首帧缺省为 `0`；输出时被钳制到 `[0, min(w,h)/2]` |
| `align` | `"left"` \| `"center"` \| `"right"`? | **（v1.5 新增）** 文本水平对齐，离散切换；**仅 `kind="text"` 允许**；缺省继承前帧，首帧缺省 `'left'`。`x` 的含义随对齐改变（左/中/右锚点） |
| `text` | string? | `kind=text` 的文本内容，离散切换（配合 `hold`）；**link 禁用** |
| `e` | string? | 引用的 `ease[].id`，作用于**全部连续属性**（x/y/a/s/w/h/r 与 fill/stroke）到下一关键帧 |
| `hold` | bool? | `true` 表示到下一关键帧对**全属性做 step 切换**，且**优先于 `e`**（修复 A3） |

> `kind="link"` 的 Key 只支持 `a` / `focus` / `z` / `st` / `e` / `hold`（及 `id` / `t`），不得含 `x` / `y` / `s` / `text`；对 `text` / `rect` 规则不变。
> v1.3 追加：`w` / `h` 只属于 `kind="rect"` 的 Key（`text` / `link` 出现即校验失败，报 `key <id> 为 <kind> 单元不应有 w/h`）；取值须为 `> 0` 的数值。
> v1.4 追加：`fill` / `stroke` 须为不带 alpha 的 `#RGB` / `#RRGGBB`（`#RRGGBBAA` 等 8 位色非法，alpha 沿用 `a` / `opacity`）；任意 `kind` 可用。
> v1.5 追加：`r` 只属于 `kind="rect"`（`>= 0` 数值），`align` 只属于 `kind="text"`（`left`/`center`/`right`），`text`/`rect` 错用 `align`/`r` 均校验失败；顶层 `bg` 须为不带 alpha 的 `#RGB` / `#RRGGBB`。

## 语义规则（v1.1 明确）

1. **稀疏继承**：任一可选属性缺失时，取该 id 上一个关键帧的值；首帧缺失取默认值（x/y=0, a=1, s=1, focus=true, z=0, st=首样式, text="", align='left', r=null）。
2. **首末外延**：首关键帧之前取其值（hold-before）；末关键帧之后取其值（hold-after）。单元不存在需用 `a=0` 显式表达，不由"无关键帧"隐含。
3. **enter / exit 边界**：由 `a` 的 `0→正` 与 `正→0` 表达；`1→0→1` 表示"淡出后重现"，与新实体（不同 `id`）语义不同。要区分"消失"与"压暗"用 `focus`，不用 `a`。
4. **确定性**：`renderFrame(ir, t) → FrameDesc` 为纯函数（输出**纯数据帧描述**，不直接画像素）；`t` 单位 **ms**，导出时 `t = frameIndex * 1000 / fps`。禁 `Date.now` / 随机 / 可变状态。

## 语义规则（v1.2 新增）

5. **父子层级合成**：`renderFrame` 递归合成绝对坐标与有效状态。根 `absX = x, absY = y`；子 `absX = parentAbsX + localX * parentAbsS`，`absY = parentAbsY + localY * parentAbsS`；有效缩放 `effectiveS = 自身 s × 父链 s`（FrameDesc 的 `s` 即有效缩放）。子单元 `x/y` 相对父单元，`parent` 为 `null` 时行为与 v1.1 完全一致。
6. **焦点与可见性沿父链合成**：有效 `focus = 自身 focus && 全部祖先 focus`；有效 `a = 沿父链 a 的乘积`；`opacity = q(有效 a × (有效 focus ? 1 : DIM_FACTOR))`；`visible = 有效 a > 0`。父单元 `a=0` 时子单元不可见；父单元 `focus=false` 时子单元按 `DIM_FACTOR=0.35` 压暗。压暗仍唯一由 core 依 focus 推导。
7. **link 求值**：`kind="link"` 的 FrameDesc 项 `x=0, y=0, s=1`、`text=""`，新增 `x1, y1, x2, y2`（端点绝对坐标，按锚点计算）与 `arrow`（bool，默认 false）；其 `a` / `focus` / `opacity` / `visible` 规则同普通单元。`depth = max(from 端点 depth, to 端点 depth)`。
8. **确定性排序**：`z` 升序 → `depth` 升序 → `id` 字典序。
9. **FrameDesc 新增字段**：每项新增 `depth`（根 0，逐层 +1；link 取两端点 depth 最大值）、`parent`（`string | null`）；link 项另新增 `x1, y1, x2, y2, arrow`。其余字段（id/kind/a/focus/z/st/text/fill/fontFamily/fontSize/stroke/strokeWidth/opacity/visible）保持原有含义，顶层 `{v,t,w,h,dimFactor,units}` 与 `canonical` 不变。

## 语义规则（v1.3 新增）

10. **rect 尺寸可声明**：`kind="rect"` 的 Key 可给 `w` / `h`（px，`> 0`）；未声明时该帧尺寸退化为 `8 * s`（v1.2 行为）。`w` / `h` 是**绝对 px**，不随父链缩放（父单元 `s` 只影响子单元的位置与有效缩放，不改变子 rect 的 `w` / `h`）。
11. **继承与插值**：`w` / `h` 与 `x` / `y` / `a` / `s` 同等参与稀疏继承（缺省取该 id 上一关键帧的值）与缓动插值；`e` 作用于全部连续属性（含 `w` / `h`），`hold=true` 时到下一关键帧对 `w` / `h` 做 step 切换。
12. **null 退化**：当相邻两关键帧中任一帧的 `w`（或 `h`）未声明时，该区间**不做算术插值**，输出退化为 `8 * 有效 s` 常量，避免 `null` 参与运算产生 `NaN`。
13. **FrameDesc 输出**：每项新增 `w`、`h` 两字段。`kind="rect"` 时为数值（`w ?? 8 * s`、`h ?? 8 * s`，`s` 为该项的**有效缩放**）；`kind="text"` 与 `kind="link"` 恒为 `null`。顶层 `{v, t, w, h, dimFactor, units}` 与 `canonical` 序列化格式不变（新字段追加在每项内）。

> **v1.3 向后兼容**：未声明 `w` / `h` 的旧 IR，其 FrameDesc 除新增的 `w` / `h` 两字段外，与 v1.2 输出**逐字段一致**（`tests/test_v13.py` 以 v1.2 内核输出的 sha256 基线守护）；`v` 仍为 `1`。

## 语义规则（v1.4 新增，ADR-0008）

14. **Key 级颜色插值**：`fill` / `stroke` 与 `x`/`y`/`a`/`s`/`w`/`h` 同等参与稀疏继承（缺省取该 id 上一关键帧的声明值，首帧缺省 `null`）；在相邻两关键帧间，若两端该颜色均非 `null`，按 `e` 缓动在 **sRGB 通道做线性插值**，每通道四舍五入到 `[0,255]` 整数并输出规范化小写 `#rrggbb`；`hold=true` 时取 `k0` 色到下一关键帧做 step 切换。
15. **null 退化（离散样式色）**：当相邻两关键帧中任一帧的 `fill`（或 `stroke`）未声明时，该区间**不做算术插值**，输出 `null`，由 `renderFrame` 回退到离散 `st` 样式表的 `style.fill` / `style.stroke`（维持 v1.3 的离散切换语义）。因此旧 IR 恒走离散样式色，FrameDesc 与 v1.3 **逐字段一致**。
16. **FrameDesc 覆盖**：`item.fill` = `state.fill ?? (style.fill || '#ffffff')`；`item.stroke` = `state.stroke ?? (style.stroke || null)`。颜色本身不带 alpha，透明度仍唯一由 `a` / `focus` 推导的 `opacity` 表达；压暗语义（DIM_FACTOR=0.35）不受颜色插值影响。
17. **导出层透传**：`src/exporters/bundle.js` 的 extras 机制无损透传 Key 级 `fill`/`stroke`；两后端（`paintCanvas` / `paintSVG`）复用同一 `FrameDesc`，无需解释 IR。

> **v1.4 向后兼容**：未声明 `fill` / `stroke` 的旧 IR（含 v1.1~v1.3 全量样例），其 FrameDesc 与 v1.3 输出**逐字段一致**（以 v1.3 内核逐帧比对守护）；`v` 仍为 `1`。

## 语义规则（v1.5 新增，ADR-0009）

18. **圆角 `r`**：`kind="rect"` 的 Key 可声明 `r`（px，`>= 0`），参与稀疏继承与连续插值（受 `e` 控制；`hold=true` 时到下一关键帧做 step 切换）。相邻两帧任一 `r` 未声明时该区间不插值，输出 `r=null`，由 `renderFrame` 按 `0` 处理。最终 `FrameDesc.r = q(clamp(st.r ?? 0, 0, min(w, h)/2))`（`w`/`h` 取该项 FrameDesc 求值后的宽高）；`text` / `link` 项恒为 `null`。
19. **对齐 `align`**：`kind="text"` 的 Key 可声明 `align`（`left`/`center`/`right`），离散切换（受 `hold` 约束），缺省 `'left'`。`FrameDesc.align` 对 text 为字符串，对 `rect` / `link` 恒为 `null`。对齐时 `x` 分别表示文本左边缘 / 中心 / 右边缘。
20. **锚点随对齐**：text 包围盒宽度估算仍为 `text.length * fontSize * 0.6 * s`，但左边界随对齐偏移：`align='left'` 为 `x`，`'center'` 为 `x - w/2`，`'right'` 为 `x - w`；各锚点（center/top/bottom/left/right）据此计算。
21. **画布背景 `bg`**：顶层可选 `bg`（`#RGB` / `#RRGGBB`），缺省规范化输出 `#0d1117`。`FrameDesc` 顶层新增 `bg`（规范化小写 `#rrggbb`）。`paintSVG` 底板矩形使用 `frame.bg`；`paintCanvas` 在非默认底色时显式铺满 `bg`；HTML 产物的 canvas CSS 背景与播放器文字色随底色明暗自适应（浅底用深色文字）。
22. **体积与兼容**：`bundle.js` extras 无损透传 Key 级 `r`/`align`，顶层 meta 透传 `bg`；HTML 内联 `render.js`/`paint.js` 时剥离注释与缩进以腾出体积预算（纯语法等价，不改语义）。

> **v1.5 向后兼容**：未声明 `bg`/`r`/`align` 的旧 IR，其 FrameDesc 剔除新增的 `bg`/`r`/`align` 三字段后与 v1.4.5 内核输出**逐字节一致**（`tests/test_v15.py` 以 tag `v1.4.5` 内核逐帧比对守护）；`v` 仍为 `1`。

## 锚点包围盒契约（v1.3，v1.2 规则的超集）

端点位置由端点 FrameDesc 的已求值几何决定；端点的 `text` 取该端点 FrameDesc 的求值 `text`。

| 端点 `kind` | 包围盒 `(x, y, w, h)` |
| --- | --- |
| `rect` | `(x, y, w, h)`，取该帧 FrameDesc 的 `w` / `h`；未声明时等于 `(x, y, 8 * s, 8 * s)`（v1.2 行为） |
| `text` | 宽度 `w = text.length * fontSize * 0.6 * s`、高度 `h = fontSize * s`；左边界按 `align` 偏移：`left` → `x`，`center` → `x - w/2`，`right` → `x - w`（`align` 缺省 `left`，与 v1.2 完全一致） |

`s` 为端点有效缩放；以字号/缩放估算文本宽度，不读取宿主字形度量（`text.length` 为 JS 字符串长度，确定性）。锚点取：`center = (x+w/2, y+h/2)`、`top = (x+w/2, y)`、`bottom = (x+w/2, y+h)`、`left = (x, y+h/2)`、`right = (x+w, y+h/2)`；`fromAnchor` / `toAnchor` 缺省 `center`。

> v1.3 起 `link` 端点会跟随 rect 的**真实**尺寸：rect 声明 `w` / `h` 后，`x1/y1/x2/y2` 按真实宽高重算；未声明 `w` / `h` 时退化为 v1.2 的 `8 * s`，端点坐标逐字段不变。

## 表达力边界（诚实声明）

- **v1.1（M0 已成立的历史结论）**：仅支持 1:1 keyed 实体的平移、缩放、淡入淡出、焦点压暗、文本/样式离散切换。
- **v1.2（ADR-0004 决策落地）**：新增 `parent` 层级容器与 `link` 连接线/箭头；仍保持 1:1 keyed 身份模型。
- **v1.3**：`rect` 可声明任意宽高（`w` / `h`，可插值），补齐"矩形只能 8×8 正方形"的表达力缺口；v1.3 时尚无圆角（v1.5 起支持 `r`）。
- **v1.5（ADR-0009）**：补齐美学表达力三件套——rect 圆角 `r`、text 对齐 `align`、画布背景 `bg`（支持浅色主题）；仍不做旋转、阴影、渐变填充、路径形变与跟随宿主 CSS 主题。
- **v1.4（ADR-0008）**：`fill` / `stroke` 可按帧做 sRGB 线性插值，满足协议/表格两个 Adapter 的「状态渐变 / 计数过渡」需求；仍为离散 `st` 样式表 + Key 级可选覆盖，不做颜色空间转换（linear-light / OKLCH）、不做 alpha 通道插值。
- **不引入 1:N 拓扑重写**：1:N 分裂 / N:1 合并不在 IR 中设专门算子，改由 **Adapter 侧身份交接**实现（由 Adapter 在分裂/合并处分配或回收稳定 `id`，IR 只表达 enter/update/exit 与连线）。
- **v1.4 已落地**：颜色插值（见上）；v1.5 已落地圆角/对齐/背景。旋转与路径形变仍推迟，见 ADR-0008 / ADR-0009 的条件触发清单。

## 体积策略

导出时 `text`/`st` 入字典去重，`keys` 做 delta 编码，避免重复键名与冗余字段；分档预算见 ADR-0003，M0 实测真实 gzip。
