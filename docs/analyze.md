# 体积 / 性能分析工具

> 两个零依赖 Node 脚本：`scripts/analyze.mjs`（测量）与 `scripts/build-index.mjs`（展示）。
> 同一条命令在 Windows Git Bash / Linux / macOS 上结果一致（不依赖 shell 工具，只用 Node 标准库）。

## 为什么需要它

优化不能靠猜。产物的三个数字——**raw、gzip、每 key 边际字节**——决定了它还能不能叫「可嵌入微组件」；
求帧的 **p99** 决定了它还能不能稳在 60fps。这两件事都必须先量出来，再谈改哪里：

- 没有拆分，就不知道 22KB 里 93% 是 runtime、只有 6% 是 IR——于是会去「优化数据」，白费力气；
- 没有分位，就不知道平均值漂亮的背后 p99 已经吃掉 74% 的帧预算。

`docs/scale-and-performance.md` 里那张表（1 万 keys → p99 12.3ms、raw 586KB / gzip 52.9KB、
单文件上限约 2000 keys）就是用同样的方法（`renderFrame` 采样 200 次取分位 + 真实
`zlib` gzip level 9）测出来的。`analyze.mjs` 把这套一次性基准固化成可重复执行的脚本，
以便每次改内核后回归对比，而不是重写一遍 `node -e '...'`。

## 脚本一：`scripts/analyze.mjs`

```bash
node scripts/analyze.mjs                                   # 体积表 + 默认两份 IR 的求帧曲线
node scripts/analyze.mjs --json                            # 机器可读（回归对比 / 喂给 CI）
node scripts/analyze.mjs --ir examples/va-attribution.json # 指定 IR（--ir 可重复）
node scripts/analyze.mjs --synthetic 2000:200 --synthetic 10000:500  # 合成 IR（keys:units，见 scale-and-performance.md 两行大样本）
node scripts/analyze.mjs --synthetic 10000:500 --emit .tmp-ir        # 把合成 IR 落盘（可 python scripts/check-ir.py 校验）
```

### 体积是怎么拆的

产物是「按顺序拼接的 `<script>` 块」（见 `src/exporters/html.js`），所以按块内已知标记定位即可，无需正则解析 JS：

| 块内标记 | 归类 |
| --- | --- |
| `root.EvolveCore` | 帧内核 |
| `root.EvolvePaint` | 绘制发射器 |
| `root.EvolveBundle` | bundle 编解码器（仅 `keys >= 100` 时存在） |
| `var here` | 播放器运行时；块内 `var ir = ` / `var b = ` 到**首个换行**为 IR 数据 |

为何「首个换行」是可靠的切点：IR 数据由 `JSON.stringify` 产出，永远单行，换行只出现在数据之后，
不会误切字符串内容。剩余字节（`doctype`/`meta`/`body`/块间换行）计入「外壳」。

**每 key 边际字节** = IR 数据段字节 ÷ keys，即「多一个关键帧要多付多少体积」；
**固定开销** = 三段 runtime（core + paint + bundle + 播放器）之和，与 keys 无关。

### 求帧怎么测的

对 `t` 在 `[0, dur]` 上均匀采样 200 次，每次用 `process.hrtime.bigint()` 单独计时，
先跑 20 次预热把 JIT 成本排除，再取 p50 / p99 / max。
`16.7ms 余量` = 16.666 − p99；占比 = p99 ÷ 16.666。

### 输出含义

- `raw / gzip`：门禁口径（toy：raw ≤ 30720 / gzip ≤ 9216；stress：raw ≤ 122880 / gzip ≤ 30720）。
- `runtime / IR / 外壳` 占比：按 raw 计。runtime 占比高说明体积由**固定运行时**主导，此时加大数据几乎免费；
  IR 占比高说明已进入「按 key 付费」区间，该考虑切片或降单元数。
- `--json`：整份结果一个对象（`artifacts[]` + `frames[]`），字段与表格一一对应，可直接 diff 两次提交。

## 脚本二：`scripts/build-index.mjs`

```bash
node scripts/build-index.mjs     # 生成 examples/out/index.html
```

扫描 `examples/` **顶层**的 `*.json`（`m1-invalid/` 等子目录是「必须被拒绝」的非法样例，不进索引），
对每份 IR 求 t=0 帧并 `paintSVG` 出首帧，base64 内联成缩略图，列出画布尺寸、units/keys、时长、IR 体积，
以及 `./<name>.html`（交互版）与 `./<name>.anim.svg`（动画版）两个链接。产物是**纯静态生成物**：
零外部请求（不引 CDN / 字体）、深色、`file://` 直接可开；不含时间戳与绝对路径，便于逐字节比对。

## 一次真实运行（2026-12-25 · Windows · Node v22.23.4）

```
## 1. 产物构成（raw / gzip 与三段占比，占比按 raw 计）
文件                   raw  gzip  runtime     IR  外壳  每key边际  keys
m0-minimal.html      21.2K  7.6K    93.0%   6.6%  0.5%    177.88B     8
m1-hierarchy.html    22.1K  7.8K    89.1%  10.5%  0.4%    132.22B    18
m1-link.html         22.0K  7.8K    89.4%  10.1%  0.4%    175.38B    13
m2-handover.html     21.6K  7.6K    91.4%   8.2%  0.4%    138.69B    13
memory-heap.html     27.4K  8.4K    72.0%  27.7%  0.3%    110.83B    70
protocol-trace.html  25.3K  8.4K    77.8%  21.8%  0.4%    108.52B    52
va-attribution.html  25.2K  8.3K    78.1%  21.6%  0.4%    101.35B    55

  固定开销（runtime 三段均值）约 19.7KB；每 key 边际约 134.98B raw（IR 数据段 ÷ keys）。

## 2. 求帧性能（t 均匀采样 200 次，60fps 预算 16.7ms）
IR                         规模       p50   p99   max      16.7ms 余量
examples/m0-stress.json    30u/600k  0.42  1.14  3.55  余 15.53ms (7%)
examples/m2-handover.json  6u/13k    0.03  0.08  1.20  余 16.59ms (0%)
```

读法：7 份产物都落在 toy 档（< 30KB raw）；runtime 固定约 19.7KB，是体积的下限，
所以这些样例「IR 占比」越高越接近真实上限；两份 IR 的 p99 都远低于 16.7ms，求帧不是瓶颈。
注意小样本的「每 key 边际」偏高（含样式表等一次性数据），规模越大越接近 `docs/scale-and-performance.md`
里的 58B raw / 5.3B gzip。

## CI

`.github/workflows/ci.yml` 的 `gates` job 在「单元测试」之后加了一步
`node scripts/analyze.mjs`（`if: runner.os == 'Linux'`），把上述数字打进日志，
方便在 PR 里直接看到体积与求帧有没有退化。
