# Keyed Frame Sequence IR · Schema v1.1

> 唯一契约。所有 Adapter 产出符合本 schema 的 JSON；`src/core` 只消费本结构。
> v1.1 修订（2026-12-24）：依据 `docs/research/无盲区尽调.md` 修复自洽性漏洞（F3 / A2 / A3）。

## 顶层

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `v` | int | schema 版本，当前 `1`（v1.1 为兼容修订） |
| `w`, `h` | int | 画布宽高（px） |
| `fps` | int | 帧率（导出用） |
| `dur` | number | 总时长（**ms**） |
| `ease` | Ease[] | 共享缓动表，`id` 被 `keys[].e` 引用 |
| `styles` | Style[] | 共享样式表，`id` 被 `keys[].st` 引用（v1.1 新增，修复 F3） |
| `units` | Unit[] | keyed 实体集合，`id` 稳定 |
| `keys` | Key[] | 稀疏关键帧，按 `(id, t)` 组织 |

## Ease

`{ id, type: "cubic-bezier" | "linear" | "step", args?: number[] }`

## Style（v1.1 新增）

`{ id, fill, fontFamily?, fontSize?, stroke?, strokeWidth? }`

- `fontFamily` 缺省取全局固定字体栈（见 ADR-0002 的确定性约束）；核心不依赖宿主字体。
- 样式按 `keys[].st` 引用，v1.1 仅支持离散切换；颜色/字号插值列为 M1 决策。

## Unit（只保留不可变身份）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 稳定 key，相邻帧同实体必须同 id（唯一） |
| `kind` | `"text"` \| `"rect"` | 单元类型（1:N / 层级 / 路径列为 ADR-0004 待决） |

> v1.1 将 `text`/`focus`/`z`/`style` 从 Unit 下沉到 Key，使文本变更、焦点迁移、层级变化可随时间表达（修复 F3）。

## Key（每关键帧的增量属性）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 引用的 Unit.id |
| `t` | number | 时间戳（**ms**），同一 id 内严格递增，落在 `[0, dur]` |
| `x`, `y` | number? | 位置（px）；缺省继承前帧，首帧缺省取 `0` |
| `a` | number? | **可见性** `[0,1]`：`0→1` 淡入（enter），`1→0` 淡出（exit）。**仅表可见性，不承担压暗**（修复 A2） |
| `s` | number? | 缩放，默认 `1` |
| `focus` | bool? | 是否焦点；**压暗唯一由 core 依 focus 推导**（非焦点整体压暗系数），禁止用 `a` 手模拟 |
| `z` | int? | 绘制层级，默认 `0` |
| `st` | string? | 引用的 `styles[].id`，离散切换 |
| `text` | string? | `kind=text` 的文本内容，离散切换（配合 `hold`） |
| `e` | string? | 引用的 `ease[].id`，作用于**全部连续属性**（x/y/a/s）到下一关键帧 |
| `hold` | bool? | `true` 表示到下一关键帧对**全属性做 step 切换**，且**优先于 `e`**（修复 A3） |

## 语义规则（v1.1 明确）

1. **稀疏继承**：任一可选属性缺失时，取该 id 上一个关键帧的值；首帧缺失取默认值（x/y=0, a=1, s=1, focus=true, z=0, st=首样式, text=""）。
2. **首末外延**：首关键帧之前取其值（hold-before）；末关键帧之后取其值（hold-after）。单元不存在需用 `a=0` 显式表达，不由"无关键帧"隐含。
3. **enter / exit 边界**：由 `a` 的 `0→正` 与 `正→0` 表达；`1→0→1` 表示"淡出后重现"，与新实体（不同 `id`）语义不同。要区分"消失"与"压暗"用 `focus`，不用 `a`。
4. **确定性**：`renderFrame(ir, t) → FrameDesc` 为纯函数（输出**纯数据帧描述**，不直接画像素）；`t` 单位 **ms**，导出时 `t = frameIndex * 1000 / fps`。禁 `Date.now` / 随机 / 可变状态。

## 表达力边界（诚实声明）

- **v1.1 支持**：1:1 keyed 实体的平移、缩放、淡入淡出、焦点压暗、文本/样式离散切换。
- **尚未支持（M1 决策 ADR-0004 待写）**：1:N 分裂 / N:1 合并、层级容器与 `parentId`、连接线/箭头、旋转与颜色插值、路径形变。表格/代码/内存 Adapter 在 M0–M2 仅使用上述已支持原语。

## 体积策略

导出时 `text`/`st` 入字典去重，`keys` 做 delta 编码，避免重复键名与冗余字段；分档预算见 ADR-0003，M0 实测真实 gzip。
