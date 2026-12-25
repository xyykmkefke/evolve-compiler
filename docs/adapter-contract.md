# M2 Adapter 接入契约与指南

> 唯一真相源：`src/ir/schema.md`（schema v1.2）与 `docs/decisions/0004-expressiveness.md`（ADR-0004）。
> 工具包：`src/adapter/kit.js`（UMD，零第三方依赖，纯通用原语）。
> 本仓库不出现任何领域代码（见 `CONTRIBUTING.md` §4）。

## 1. 三类仓库边界

| 类别 | 位置 | 职责 | 禁止 |
| --- | --- | --- | --- |
| **编译器仓库** | 本仓库（`src/ir`、`src/core`、`src/exporters`、`src/adapter`、`scripts`） | 定义并校验 IR、确定性求帧、薄发射器、提供领域无关 Adapter SDK 与接入契约 | 不解析具体格式、不 import 领域库、不内置业务样例数据、不做自动布局引擎 |
| **内容仓库** | 外部仓库（Adapter 主体所在） | 读取领域输入，承担布局/度量/稳定身份/身份交接，产出符合 schema v1.2 的 IR JSON | 不修改 core 语义、不绕过 check-ir.py |
| **生成产物** | 构建输出（如 `examples/out/`，由主线统一重建） | 单文件 HTML/SVG，消费同一 `FrameDesc`；零第三方运行时依赖 | 不引入外部请求、不解释 IR |

**真实 table-diff Adapter 主体属于外部内容仓库，本仓库不内置。** 本仓库只提供契约（`src/ir/schema.md`、本文档）与通用工具（`src/adapter/kit.js`），以及用于验证契约的 toy 级样例 `examples/m2-handover.json`。

## 2. Adapter 职责

core 只消费 `{v,w,h,fps,dur,ease,styles,units,keys}` 的 JSON，不认识任何输入形态。Adapter 在内容仓库侧负责四件事：

1. **布局**：把前后两份领域状态映射到带绝对/相对 px 坐标的单元集合；以 `parent` 声明容器层级（子 `x/y` 相对父，core 递归合成 `absX = parentAbsX + localX * parentAbsS`）。
2. **度量**：按固定度量契约算出坐标与文本宽度，不读 DOM、字体或宿主环境。
3. **稳定身份**：为前后状态分配稳定 `id`，相邻帧同实体必须同 `id`；调用 `stableKeys` 时用显式 `keyOf` 提供身份提示，新增项由 SDK 分配不冲突的新 key。
4. **身份交接**：IR 保持 1:1 keyed 语义，不设 1:N 分裂 / N:1 合并算子（schema v1.2「表达力边界」、ADR-0004 §3）。当一变多或多变一时，Adapter 用 `handover` 显式编排：父单元 `a: 1→0` 淡出，每个子单元首帧取父位置并 `a: 0→1` 淡入位移到各自目标位置。

> 焦点压暗**只能**由 core 依 `focus` 推导（`DIM_FACTOR = 0.35`）；禁止用 `a` 手模拟压暗。深层嵌套下 `a` 沿父链相乘，因此交接中的父/子单元应挂在**保持 `a=1` 的容器**下，避免与淡出父单元形成父子链导致双重衰减。

### 2.1 实践提示（来自真实 table-diff Adapter 接入）

调研记录见 `docs/research/M2-外部Adapter接入.md`，两条最易踩的坑：

1. **按需拆分单元粒度**：机械地「一个单元格一个单元」会把体积撑破预算（真实案例：46 units / 135 keys → 31406 B raw / 9454 B gzip，超 toy 档；改为「仅变更行拆到列级、其余整行」后 18 units / 55 keys → 25353 B / 7611 B 通过）。只在需要精确高亮或锚点连线的局部拆到细粒度，其余用整行/整块单元。
2. **可变属性按 `(id, t)` 合并，不要追加同 t 关键帧**：给已有时间点补 `focus` 等属性时应合并到该关键帧；直接 `push` 一条同 `t` 的新 key 会被 `check-ir.py` 以「存在重复时间戳」拒绝（同 id 内 `t` 必须严格递增）。

## 3. 固定度量与等宽网格约定

- 坐标系为绝对 px，原点在画布左上；`t` 与 `dur` 单位 **ms**，导出时 `t = frameIndex * 1000 / fps`。
- 等宽网格固定度量：`gridLayout({x, y, colWidth, rowHeight})(row, col)` 返回 `{ x: x + col * colWidth, y: y + row * rowHeight }`。`x/y` 为网格原点，`colWidth/rowHeight` 为固定列宽/行高（正数），不读 DOM 或字体度量。
- 与 core 的锚点包围盒契约（schema v1.2）保持一致：`rect` 为 `(x, y, 8*s, 8*s)`；`text` 为 `(x, y, text.length * fontSize * 0.6 * s, fontSize * s)`；锚点取 `center|top|bottom|left|right`。文本按 `text.length` 等宽近似，固定字体栈 `monospace`；全角字符宽度低估属已知环境风险（见 `STATUS.md`），跨 OS 像素一致不作为生死线。

## 4. kit API 与用法片段

```js
const kit = require('./src/adapter/kit.js');       // 浏览器全局：EvolveKit
```

### 4.1 `stableKeys(before, after, keyOf)`

给定前后两组状态与显式 key 提取函数，返回稳定身份映射：

```js
const map = kit.stableKeys(before, after, item => item.id);
// { keys: string[], beforeKeys: string[], retained: string[], fresh: string[] }
// keys 与 after 等长、逐项对应；retained/fresh 为按 after 顺序的保留/新分配 key
```

- `before` 中的既有 key 保留；`after` 新增项分配不与 `before`/`after` 任何提示 key 冲突的确定性新 key（从 `k1` 起递增，不依赖随机或 `Date.now`）。
- 1:1 身份模型：同一提示 key 被 `after` 多项重复声明时，仅首项继承，其余分配新 key。
- `keyOf` 缺失、非函数或某项未返回非空字符串时抛出带 `stableKeys` 前缀的 `TypeError`。

### 4.2 `gridLayout({x, y, colWidth, rowHeight})`

返回纯函数 `(row, col) => {x, y}`，配置标量在构造时冻结，后续修改入参不影响结果；非法度量或负索引抛出 `RangeError`/`TypeError`。

```js
const at = kit.gridLayout({ x: 40, y: 20, colWidth: 96, rowHeight: 28 });
at(2, 3); // => { x: 328, y: 76 }
```

### 4.3 `handover({parentId, childIds, t, dur, parentPos, childPos, ease, style, focus, z, hold})`

按 ADR-0004 生成交接 Key 数组（**纯数据 `Key[]`，不构造完整 IR**）：

```js
const keys = kit.handover({
  parentId: 'u_parent',
  childIds: ['u_child_a', 'u_child_b'],
  t: 200, dur: 500,                       // ms，交接区间 [t, t + dur]
  parentPos: { x: 40, y: 60 },
  childPos: [{ x: 40, y: 40 }, { x: 40, y: 100 }],
  ease: 'lin', style: 'item', focus: true, z: 2
});
// 6 条 Key：父 (t, a:1) → (t+dur, a:0)；
// 每个子 (t, x/y=parentPos, a:0, e) → (t+dur, x/y=childPos[i], a:1)
```

- `ease` / `hold` 写在区间首帧（`e` 作用于全部连续属性；`hold: true` 优先于 `e`，表示 step 切换）；`style`→`st`、`focus`、`z` 写在全部生成帧上。均可选，但引用 `ease`/`style` 时须在 IR 的 `ease`/`styles` 表中存在。
- 调用方须确保 `t` 与 `t + dur` 不与该 `id` 的其他关键帧时间戳重复（`check-ir.py` 禁止同 id 重复时间戳），且属于 `[0, dur_total]`。
- 完整可校验样例见 `examples/m2-handover.json`（1:N 交接 + `parent` 层级 + `link` 箭头 + `focus=false` 压暗）。

### 4.4 `stepPlan({steps, hold, transition, start})`

把「一步 = 过渡 transition + 停留 hold」的步序列累加成**绝对时间表**（毫秒），方便 Adapter 把「步」对齐到关键帧时点（步模型心智，见 `docs/research/同行学习.md`）：

```js
const plan = kit.stepPlan({
  steps: [{ hold: 1200 }, { transition: 400, hold: 900 }, { transition: 400, hold: 1200 }],
});
// { dur: 4100,
//   steps: [ {index:0, enter:0,    settle:0,    end:1200},
//            {index:1, enter:1200, settle:1600, end:2500},
//            {index:2, enter:2500, settle:2900, end:4100} ] }
```

- `enter` = 进入该步（过渡开始）；`settle` = 过渡结束、该步状态完全就位；`end` = 停留结束（= 下一步的 `enter`）；`dur` = 最后一步的 `end`。
- 缺省：`hold` 1000 ms、`transition` 400 ms、`start` 0；**`steps[0]` 的 `transition` 缺省为 0**（前面没有可过渡的状态）。
- 纯函数、可重复；非法输入（空数组、非对象项、负值、`NaN`）抛出带 `stepPlan` 前缀的 `TypeError`/`RangeError`。
- 只产出时间表、不产出 Key——Key 仍由 Adapter 按自己的语义写到这些时点上（如 `settle` 时刻写新状态）。

## 5. IR 产出与校验命令

Adapter 产出的 JSON 必须通过下列门禁（Windows Git Bash，Python / Node）：

```bash
python scripts/check-ir.py examples/m2-handover.json
node scripts/build.js examples/m2-handover.json "$TMPDIR"
python scripts/check-artifact.py "$TMPDIR/m2-handover.html" --tier toy
python -m unittest discover -s tests -v
```

- `check-ir.py`：schema v1.2 校验（版本、id 唯一、引用完整、`parent` 无环、`link` 端点与锚点、时间戳单调与边界、Key 字段合法性）；`build.js` 写入前自动执行，失败即不写入。
- `build.js`：产出 `<name>.html`（单文件互动组件）与 `<name>.svg`（`t=0` 静态帧），两者消费同一 `FrameDesc`。测试时构建到临时目录，**不写 `examples/out/`**（由主线统一重建）。
- `check-artifact.py`：分档体积预算 `toy` raw ≤ 30720 B / gzip ≤ 9216 B，`stress` raw ≤ 122880 B / gzip ≤ 30720 B；并检查零外部依赖、closed Shadow DOM、`:host{all:initial}` 作用域前缀、无全局 `__evolve_ir`。

## 6. 零领域代码边界与验收清单

本仓库不得 import 代码解析 / 表格 / 内存 / 协议库，不得实现领域语义、自动布局或文本换行；`src/adapter/kit.js` 只处理 `before/after/item`、通用坐标与 Key 数据。Adapter 主体放在外部内容仓库，通过本契约与本仓库解耦。

接入新 Adapter 前逐项确认：

- [ ] 所有输入解析、布局与度量逻辑位于外部内容仓库，本仓库无领域 import 与领域分支。
- [ ] 身份由 `stableKeys` 显式分配，相邻帧同实体同 `id`，新增 key 不与既有冲突，同一调用可重复得到一致结果。
- [ ] 布局使用固定度量（等宽网格 `gridLayout`），无 DOM / 字体 / `Date.now` / 随机读取。
- [ ] 1:N / N:1 通过 `handover` 显式交接：父 `a:1→0`，子首帧位于 `parentPos` 且 `a:0`，末帧位于 `childPos` 且 `a:1`；交接父子不挂在同一淡出父链下。
- [ ] 可变属性全部下沉到 `Key`；`Unit` 只含 `id`/`kind`/`parent` 与 `link` 的不可变声明；`link` 的 Key 不含 `x`/`y`/`s`/`text`。
- [ ] 压暗由 core 依 `focus` 推导，未用 `a` 手模拟；`a` 仅表达可见性 enter/exit。
- [ ] `python scripts/check-ir.py <ir.json>` 通过；`node scripts/build.js <ir.json> <tmpdir>` 与 `python scripts/check-artifact.py <tmpdir>/<name>.html --tier toy|stress` 通过。
- [ ] 全量单测 `python -m unittest discover -s tests -v` 通过，无既有门禁回退。
