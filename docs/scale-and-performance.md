# 规模与性能实测（T0.4）

> 日期：2026-12-25 · 环境：Windows / Node 22.23 / 单线程
> 方法：`renderFrame` 采样 200 次取分位（`process.hrtime.bigint()`）；产物体积用 `check-artifact.py` 的真实 gzip（`compresslevel=9`）

## 求帧耗时

| IR 规模 | p50 | p99 | max | 60fps 余量（16.7 ms） |
| --- | ---: | ---: | ---: | --- |
| `va-attribution`（55 keys） | 0.08 ms | 0.96 ms | 1.97 ms | 充裕 |
| `m0-stress`（600 keys / 30 units） | 0.43 ms | 2.29 ms | 2.81 ms | 充裕 |
| 2000 keys / 200 units | 2.75 ms | 7.45 ms | 7.63 ms | 够（p99 约占 45%） |
| **10000 keys / 500 units** | 7.12 ms | 12.34 ms | 13.84 ms | 勉强（p99 约占 74%） |

结论：**求帧不是瓶颈**。1 万 keys 在 60fps 下仍能跑，但余量只剩 1/4；超过 2 万 keys 会掉帧。

## 产物体积

| IR 规模 | raw | gzip | stress 档预算 | 结果 |
| --- | ---: | ---: | --- | --- |
| 600 keys | 70132 B | ~13.6 KB | 120 KB / 30 KB | 通过 |
| **10000 keys** | **585925 B** | **52916 B** | 120 KB / 30 KB | **超 4.8× / 1.7×** |

单 key 边际成本（bundle 编码已启用时）：约 **58 B raw / 5.3 B gzip**，另有约 7 KB 固定开销（runtime + 解码器）。

## 由实测反推的实用上限

- 按 raw 预算：`(122880 − 7000) ÷ 58 ≈ 2000 keys`
- 按 gzip 预算：`(30720 − 7000) ÷ 5.3 ≈ 4470 keys`

→ **单文件嵌入的实用上限约 2000 keys（受 raw 档限制）**。这与 M0 设定 stress 档时假设的「20 步 × 30 单元 = 600 keys」相差约 3 倍，说明：

1. 600–2000 keys 属正常可用区间；
2. **超过约 2000 keys 不应走单文件嵌入**，应改为：
   - 按时间轴切片成多个产物（每个 ≤2000 keys，用 play 链起来），或
   - 降低单元数（把静态不变的背景文字合并成整行/整块单元，见 `docs/research/M2-外部Adapter接入.md` 的教训），或
   - 接受体积变大并放弃 toy/stress 预算（此时它不再是「可嵌入微组件」）。

## 复现

```bash
# 求帧耗时（脚本见提交历史中的临时基准，方法：200 次采样取分位）
node -e '...'   # 或直接用 tests/test_m2_bundle.py 的体积断言部分做体积回归

# 体积
node scripts/build.js <ir.json> <outdir>
python scripts/check-artifact.py <outdir>/<name>.html --tier stress
```

## 待办（转 P2/P4）

- 若真实场景需要 ≥5000 keys 单文件，需要新的压缩层（例如把 `x/y/w/h` 列存为 typed array 再 base64、或对 FrameDesc 而非 IR 做编码）；
- 当前结论只测了 `renderFrame` 纯计算，未测浏览器端 `paintCanvas` 的绘制耗时（需真实浏览器 perf 采样）。
