# Demo：把「协议 / 状态机轨迹」编译成动画

> 日期：2026-12-25 · 产物：`examples/out/protocol-trace.html`（单文件互动）、`protocol-trace.anim.svg`（SMIL 动画）、`protocol-trace.svg`（t=0 静态帧）
> IR：`examples/protocol-trace.json` · schema v1.3 · 领域无关（本仓库零领域代码）

## 为什么做这个 demo

此前两个真实样例分别演示「表格前后状态」（M2）与「分类归属随时间落定」（va-attribution）。这一类输入的特点完全不同：**时序强、同一实体多次迁移**——同一条连接要经历 idle → active → redirect → active → closed 多次状态切换，且事件天生带真实时间戳。本 demo 用一个**真实运行的 HTTP 会话轨迹**压测 IR 在「一个 keyed 实体多次离散迁移 + 时间轴推进」场景下的表达力是否够用。

## 数据来源（真实运行，非编造）

用 Node 起本地 HTTP 服务，真实发起请求并记录每步时间戳：

```bash
# 在临时目录（不入库）执行
node record-trace.mjs        # 起 127.0.0.1 随机端口服务 + 真实客户端
sha256sum trace.json
```

- 服务端点：`/a`(200)、`/redir`(302→`/b`)、`/b`(200)、`/health`(200)、`/missing`(404)、`/slow`(延迟 420ms 后 200)
- 客户端：3 条 keep-alive 连接（`conn#1` 依次走 `/a`→`/redir`→跟随 302 到 `/b`→`/health`；`conn#2` 走 `/missing`；`conn#3` 走 `/slow`），共 **6 个真实请求**
- 连接真实性佐证：`conn#1` 的 4 个请求复用同一客户端本地端口（`localPort` 相同），`conn#2`/`conn#3` 各自独立端口
- 原始记录 `trace.json` **sha256**：`e3361c447c5dd9dcbd8d292b2d393d519ff19b972146b0cdf90f6cc8d7bb5aee`
- 真实时间跨度：`21.81 ms → 475.59 ms`；最慢响应 `/slow` 耗时 `432.74 ms`

命令与摘要（真实 stdout 节选）：

```
conn#1  t=21.81ms  GET /a        -> 200  14.39ms  localPort=56977
conn#1  t=36.78ms  GET /redir    -> 302   1.03ms  localPort=56977
conn#1  t=37.98ms  GET /b        -> 200   0.83ms  localPort=56977
conn#1  t=38.93ms  GET /health   -> 200   0.79ms  localPort=56977
conn#2  t=39.78ms  GET /missing  -> 404   2.97ms  localPort=56978
conn#3  t=42.85ms  GET /slow     -> 200 432.74ms  localPort=56979
```

原始 `trace.json` 与 Adapter（`record-trace.mjs` / `trace-to-ir.mjs`）均为一次性脚本，放在临时目录、**不入库**（本仓库零领域代码）。复现见文末。

## 映射规则

Adapter 读取 `trace.json`，产出 `examples/protocol-trace.json`。

| 轨迹字段 | IR 表达 |
| --- | --- |
| 每个 `conn`（HTTP 连接） | 一个 `rect` `r_connN`（`w=150,h=46`，v1.3 Key 级宽高）+ 一个标题 `text` `t_connN`（如 `conn#1`）；按行上下排布 |
| 每个事件（请求完成） | 一个 `text` `ev_*`，`t` = 事件完成时间比例映射，内容 `GET /a 200 14ms`；放在该实体 rect **下方**、沿水平时间轴推进，`a:0→1` 逐条点亮 |
| 连接状态 | rect 的 `st` 离散切换：`box_idle`(灰) / `box_active`(蓝) / `box_redirect`(紫) / `box_error`(红) / `box_closed`(暗灰)；实体颜色随状态变化 |
| 事件 → 实体 | `link`（`arrow:true`，`from=ev_*` 左锚点 → `to=rect` 右锚点） |
| 302 跳转 | `link` `lk_jump`（`arrow:true`，`/redir` 事件 → 被跟随的 `/b` 事件，紫色），`a:0→1` 画出 |
| 404 错误 | 事件文本切红色 `ev_err`；错误窗口内其余两条连接 rect/标题 `focus:false`（由 core 统一压暗到 0.35），错误连接保持焦点 |
| 结论文本 | `t_conc`：`6 events · 3 conns · 1 redirect · 1 error`，最后淡入 |

### 时间映射（比例 + 叙事节拍下限）

- `dur=3500 ms`，`fps=30`。真实完成时间线性映射到 `[200, 3200] ms`（`scale = 3000 / (475.59 − 21.81)`）。
- 前 5 个事件真实完成时间挤在 ~7 ms 内，纯比例映射会在 1 帧内并闪；因此对相邻事件施加 **最小节拍 180 ms** 的单调下限（`t_i = max(prop_i, t_{i-1}+180)`）。最慢的 `/slow` 完成仍落在比例位置的 ~3200 ms。此举是**排期**而非放宽预算，`dur` 与预算均未放宽。

### 布局

- 画布 `660×400`。3 个实体各行一条水平「泳道」，rect 在左侧（`x=18`），事件在 rect 下方沿 `x∈[180, 632]` 按时间推进。
- 同一实体事件过密时用 **2 条子车道 + 单调最小间距（标签宽度+10px）** 防重叠；右边界预留标签宽度，保证不越界（已用 0–3500 ms 全帧扫描校验：无越界、无事件文本重叠）。

## 实测

| 项 | 值 |
| --- | --- |
| IR | **21 units / 52 keys / 13 styles**，`dur=3500` |
| 单文件 HTML | raw **27165 B** / gzip **8814 B**（toy 档预算 30720 / 9216，余量 gzip 402 B） |
| t=0 静态 SVG | 1042 B |
| SMIL 动画 SVG | **106 帧** / raw 266649 B / gzip **3855 B** |
| 门禁 | `check-ir.py`、`build.js`（写前校验）、`check-artifact.py --tier toy` 全部通过 |

## 这个 demo 暴露的能力缺口

1. **IR 无自动避让 / 换行**：事件标签沿时间轴推进时完全可能重叠；当前靠 Adapter 侧手工「子车道 + 最小间距 + 右边界预留」规避。事件数或标签更长时，只能由 Adapter 自行缩字号、拆行、减粒度，IR/Schema 不提供任何碰撞检测、文本换行或自动布局——这正是本样例把「时间轴 + 同实体多事件」压满后才显形的缺口。
2. **时间轴只能线性**：真实轨迹「快事件挤成一团、慢响应拖很长」时，纯比例会让快事件并闪。IR 只有一个全局 `dur` 和线性 `t`，**没有对数轴 / 分段时轴 / 时间 warp 算子**，只能由 Adapter 在映射里手工加节拍下限（这会牺牲比例保真度）。
3. **link 只能直线直连、锚点固定**：事件→实体多条箭头汇聚到 rect 同一锚点，出现交叠与穿过文本，IR 无正交路由、无曲线、无箭头束合并。
4. **颜色只能离散切换**：状态色靠 `st` 硬切（M2 才规划颜色插值），无法做「颜色渐变表示状态过渡」，协议的「状态渐变」只能瞬时切换。
5. **无「车道 / 子行」概念**：事件行的子车道是 Adapter 在 `y` 上手算的，`link` 只能挂到矩形/文本单元，不能挂到「某条泳道」，因此「事件→它所属子车道」无法原生表达。
6. **文本为单行、无截断策略**：长标签只向右延长，IR 不管边界，越界与否全由 Adapter 保证。

## 复现

```bash
# 1) 临时目录里记录真实轨迹（不入库）
node record-trace.mjs                       # 产出 trace.json
# 2) 用 Adapter 转 IR（零依赖，一次性脚本，不入库）
node trace-to-ir.mjs trace.json <repo>/examples/protocol-trace.json
# 3) 校验 + 构建 + 门禁
python scripts/check-ir.py examples/protocol-trace.json
node scripts/build.js examples/protocol-trace.json examples/out --animated-svg
python scripts/check-artifact.py examples/out/protocol-trace.html --tier toy
```

IR 与三份产物入库，供直接查看；`trace.json` 本身不入库（属运行产物），仅记录 sha256 以便追溯。本次接入**未修改 `src/` 任何文件**（core 能力足够，无需扩展）。
