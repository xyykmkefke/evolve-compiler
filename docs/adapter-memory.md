# Demo：把一次真实堆快照编译成演进动画

> 日期：2026-12-25 · 产物：`examples/out/memory-heap.html`（单文件互动）、`memory-heap.anim.svg`（SMIL 动画）、`memory-heap.svg`（t=0 静态帧）
> IR：`examples/memory-heap.json` · schema **v1.3** · 本仓库**零领域代码**（Adapter 与 dump 脚本均不入库）

## 为什么做这个 demo

这是 P1 的第一个**真实领域 Adapter**：输入不是手工编的中间格式，而是**一个真跑起来的 Python 进程里、真实存在的对象图**（`id()` 地址 + `sys.getsizeof` 字节数都是运行时读出来的）。目的是在真实场景里验证 IR 的三项能力够不够用：

1. 深层 `parent`（容器 → 子对象 → 标签，最深 5 层）；
2. 指针 `link`（共享引用 + 环）；
3. v1.3 的 Key 级 `w` / `h`（矩形尺寸与字节数成正比，不再是 8×8）。

## 数据来源（真实运行，非编造）

- 脚本：`dump_heap.py`（临时目录 `%TEMP%\p1-memory\`，**不入库**）
- 运行环境：Python 3.13.14（Windows）
- dump sha256：`f0443d9fe775aa4e236e59a7266220231e0ad0484b6e750323acb95473184290`
  （`sys.getsizeof` 是 CPython 实现细节，跨版本会变；`id()` 地址每次运行不同，**重跑 sha256 必然不同**，属预期）

被 dump 的对象图（源码即 `dump_heap.py` 的 `build()`，含一个 dict 树、一个 list 链、两条共享引用、一个环）：

```
env(dict) ── meta(dict) ── cfg(dict) ── pool(list) ── pool[0..2](dict)
   │            │                                     
   │            ├─ tags(list)                          
   │            └─ root ──────────────┐ (环: meta → env)
   ├─ users(list) ── users[0](dict) ──┐
   │             └─ users[1](dict) ──┤ (共享: 两条都指向 shared)
   └─ shared(dict) ◄─────────────────┘
```

命令与 stdout 摘要：

```console
$ cd %TEMP%/p1-memory && python dump_heap.py
nodes = 12 edges = 14 total_bytes = 2008
  dict  id=1806561148672 size=184  $
  dict  id=1806561148288 size=184  $.meta
  list  id=1806561148352 size=88   $.users
  dict  id=1806561148224 size=272  $.shared
  dict  id=1806561148160 size=184  $.meta.cfg
  list  id=1806561148480 size=88   $.meta.tags
  dict  id=1806561147840 size=184  $.users[0]
  dict  id=1806561147776 size=184  $.users[1]
  list  id=1806561148032 size=88   $.meta.cfg.pool
  dict  id=1806561148096 size=184  $.meta.cfg.pool[0]
  dict  id=1806561147968 size=184  $.meta.cfg.pool[1]
  dict  id=1806561147904 size=184  $.meta.cfg.pool[2]
  ...
  edge cycle  1806561148288 -> 1806561148672 (root)     # meta 反向引用 env
  edge shared 1806561147840 -> 1806561148224 (ref)      # users[0] → shared
  edge shared 1806561147776 -> 1806561148224 (ref)      # users[1] → shared
$ node memory-to-ir.mjs heap.json > memory-heap.json
```

dump 的 JSON 字段：`{python, platform, root, nodes:[{id,addr,type,size,path,refs[],...}], edges:[{from,to,key,kind}]}`；`kind ∈ {child, shared, cycle}`，`child` 即结构边（转 `parent`），其余转 `link`。

## 映射规则

| dump 字段 | IR 表达 |
| --- | --- |
| 每个对象（12 个） | 一个 `rect`，Key 级 `w = h = max(12, round(size × 0.28))`（同一 scale；184 B→52 px、88 B→25 px、272 B→76 px） |
| `type` + `size` | 该 rect 的**子** `text`（`parent: <rect>`），内容 `"dict 184 B"`，贴在 rect 下方（`y = h + 4`，`x` 按 `len×fontSize×0.6` 估算居中） |
| `kind: child` 边 | 子 rect 的 `parent`（`parent` 只表达几何/透明度合成，坐标因此写成**相对父 rect** 的局部坐标） |
| `kind: shared` / `cycle` 边（3 条） | `link`，`from`/`to` 指向对象 rect，`fromAnchor: right`、`toAnchor: left`、`arrow: true` |
| 布局 | 按 `child` 树算深度 → 分列（深度 0..4 共 5 列，列间距 26 px），列内按出现序堆叠（行距 26 px）；画布按内容 + 边距算出 509×361 |
| 对象字节数 | 决定性视觉量：rect 面积即字节数 |

时间轴（`dur = 3600 ms`，`fps = 30`）：

| 区间 | 事件 |
| --- | --- |
| 0 | 12 个 rect 全部以**灰色**（`off`）出现，标签 `a=0`（首帧在揭示前 160 ms，`hold-before` 保证此前不可见） |
| 700 / 1020 / 1340 / 1660 / 1980 | 按深度 0→4 逐层"展开"：父容器先亮（`st` 切 `on`，最大对象切 `big`），子对象标签 280 ms 内淡入 |
| 2310 / 2480 / 2650 | 三条引用边逐条画出（`a: 0→1`，各 140 ms） |
| 3050 | 焦点收束：除**最大对象** `shared`（272 B）外全部 `focus: false`，由 core 统一压暗到 0.35 |
| 3150–3600 | 结论文本 `heap: 12 objects / 1.96 KB` 淡入 |

## 实测

| 项 | 值 |
| --- | --- |
| 对象 / 结构边 / 引用边 | 12 / 11 / 3（2 shared + 1 cycle） |
| IR | 28 units（12 rect / 13 text / 3 link）/ 70 keys / 7 styles，13230 B（minify 7747 B） |
| 最大 `parent` 深度 | **5**（`text(pool[0]) → rect(pool[0]) → pool → cfg → meta → env`） |
| 单文件 HTML | 28034 B / gzip **8494 B**（toy 档 30720 / 9216，余量 raw 2686 B / gzip 722 B） |
| t=0 静态 SVG | 1718 B |
| SMIL 动画 SVG | 109 帧 / 325797 B / gzip **4828 B** |
| 门禁 | `check-ir.py`、`build.js`（写前校验）、`check-artifact.py --tier toy` 全通过；CI 已纳入构建与门禁循环 |

布局自检（读 FrameDesc）：t=0/1200/2500/3300 四个时刻 12 个 rect 两两重叠数均为 **0**，`maxX=465 < 509`、`maxY=297 < 361`，不越界。终态帧文本核对：12 条 `dict/list N B` + `heap: 12 objects / 1.96 KB`。

## 这个 Adapter 暴露的能力缺口（如实）

1. **文本无法随 rect 自动居中/对齐**。`text` 是独立单元，只有相对父的 `x`/`y`，没有"居中锚点"；本 Adapter 只能用 `len(text) × fontSize × 0.6` 估算宽度再手算偏移（schema 锚点契约里也是这个估算式），与实际字形有偏差，等宽字体下尚可、比例字体必偏。
2. **`link` 没有路由与避让**。只有 `center/top/bottom/left/right` 五个锚点的**直线**，没有折线/waypoint。回边（深度 2 → 深度 1 的 `users[*] → shared`、`meta → env`）只能从右锚点出发反向横跨，线会压过中间列的标签（见 `memory-heap.anim.svg` 终态）。
3. **`parent` 只是坐标/透明度合成，不是"包含"**。子对象坐标可以超出父 rect 边界（本 demo 就超出了：列布局相对父偏移很大），IR 没有裁剪、也没有"父矩形包住子矩形"的约束或自动布局——布局必须 Adapter 全算。
4. **`w`/`h` 是绝对 px，不随父链 `s` 缩放**（v1.3 规则 10）。想表达"放大看某个子树"，只能连 `w`/`h` 一起手写关键帧，不能靠父 `s` 缩放带动子矩形尺寸。
5. **压暗无法"只压一层"**。`focus` 沿父链逻辑与（`own && 全部祖先`），但压暗只乘一次 0.35；要好地表达"父暗子更暗"的层次感，IR 没有分级 dim（也不能用 `a` 手模拟——被契约禁止）。
6. **没有"对象被 GC/释放"的语义**。释放只能写 `a: 1→0`，与"移出视野"无差别；本 demo 全部对象常驻，未覆盖 drop（也无法表达"悬空引用"这类真正有意思的场景）。
7. **颜色只能离散切换**（`st`）。"点亮"只能靠 `a` 渐变或硬切，没有颜色插值（推迟 M2），所以本 demo 的亮起是 hard switch + 标签淡入。
8. **文本单行、无换行、无内嵌标签**。rect 里放不下文字，只能挂在外面当子单元；节点一多，标签会先于矩形碰撞。

## 复现

Adapter 与 dump 脚本是一次性脚本，**未入库**（本仓库零领域代码）。复现步骤：

1. 把 `dump_heap.py`、`memory-to-ir.mjs` 放到任意临时目录，`python dump_heap.py`（产出 `heap.json`，地址与 sha256 每次不同，属预期）
2. `node memory-to-ir.mjs heap.json > memory-heap.json`，拷到 `examples/memory-heap.json`
3. `python scripts/check-ir.py examples/memory-heap.json`
4. `node scripts/build.js examples/memory-heap.json examples/out --animated-svg`
5. `python scripts/check-artifact.py examples/out/memory-heap.html --tier toy`

IR 与三份产物入库，供直接查看；dump 与 Adapter 不入库，仅记录 sha256 以便追溯。**本 demo 未修改 `src/` 任何文件**：`parent` / `link` / `w`/`h` 三项能力在真实场景下均够用，缺口集中在**布局与排版**（应由后续 Adapter/上层工具链解决），不在内核。
