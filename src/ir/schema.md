# Keyed Frame Sequence IR · Schema v1

> 唯一契约。所有 Adapter 产出符合本 schema 的 JSON；`src/core` 只消费本结构。

## 顶层

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `v` | int | schema 版本，当前 `1` |
| `w`, `h` | int | 画布宽高（px） |
| `fps` | int | 帧率（导出用） |
| `dur` | number | 总时长（ms） |
| `ease` | Ease[] | 共享缓动表，`id` 被 `keys[].e` 引用 |
| `units` | Unit[] | keyed 实体集合，`id` 稳定 |
| `keys` | Key[] | 稀疏关键帧，按 `(id, t)` 组织 |

## Unit

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 稳定 key，相邻帧同实体必须同 id（唯一） |
| `kind` | `"text"` \| `"rect"` | 单元类型 |
| `z` | int | 绘制层级 |
| `style` | string | 样式引用（颜色 / 字号 / 字体栈） |
| `text` | string? | `kind=text` 时的文本内容 |
| `focus` | bool | 是否为焦点；非焦点单元压暗 |

## Key

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 引用的 Unit.id |
| `t` | number | 时间戳（ms），同一 id 内严格递增，落在 `[0, dur]` |
| `x`, `y` | number | 位置（px） |
| `a` | number? | 不透明度 `[0,1]`，`0→1` 表示新增淡入，`1→0` 表示删除淡出 |
| `s` | number? | 缩放，默认 `1` |
| `e` | string? | 引用的 `ease[].id`，描述到下一关键帧的缓动 |
| `hold` | bool? | `true` 表示到下一关键帧做离散切换（文本变更 / 结构跳变），不做插值 |

## 语义约束

- **enter / update / exit**：由关键帧的 `a` 表达，无需显式标记；`t=0` 时 `a=0` 为新增，`t=dur` 时 `a=0` 为删除。
- **keyed 连续**：相同 `id` 的单元在相邻帧间保持身份，`renderFrame` 只插值其属性。
- **稀疏**：只存发生变化的关键帧，不存逐帧快照。
- **确定性**：`renderFrame(ir, t)` 为纯函数，不依赖 `Date.now` / 随机 / 可变状态。

## 体积策略

导出时对 `keys` 做 delta 编码 + 字典压缩，避免重复键名与冗余字段；目标单文件 `<30KB`、gzip `<9KB`。
