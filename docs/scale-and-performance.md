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

## 浏览器端绘制耗时（2026-12-25 补测）

> 环境：Edge `Edg/159.0.4402.78` headless（`--disable-gpu` 软件光栅），Windows · 脚本 `scripts/bench-paint.mjs`（CDP 驱动，零第三方依赖）· 每例 60 帧 · 三次跑 p50 极差 ≤ 0.2 ms

| IR | keys / units | paint p50 | flush p50 | total p50 | total p99 |
| --- | --- | ---: | ---: | ---: | ---: |
| `va-attribution` | 55 / 15 | 0.0 ms | 0.1 ms | 0.2 ms | 2.9 ms |
| `m0-stress` | 600 / 30 | 0.4 ms | 1.2 ms | 2.1 ms | 5.2 ms |
| 合成 IR（`analyze.mjs --synthetic 2000:200` 产出，过 check-ir.py） | 2000 / 200 | 0.6 ms | 0.3 ms | 2.0 ms | 3.2 ms |

口径：**paint** = `EvolvePaint.paintCanvas` 调用耗时（不含求帧）；**flush** = 之后 `getImageData(0,0,1,1)` 强制落栅格，把光栅时间算进来；**total** = `renderFrame` + paint + flush，即播放器每帧 `draw()` 的完整路径。

结论：**绘制也不是瓶颈**——2000 keys / 200 units 时每帧 total p50 约 2 ms、p99 约 3–5 ms，离 60fps 的 16.7 ms 预算仍有 3 倍以上余量（还是在 headless 软件光栅下的保守值）。

边界：headless + 软件光栅 ≠ 真实 GPU 合成；不含浏览器合成与显示（present）时间；`performance.now()` 在 Chromium 里分辨率约 100 µs，故小于 0.1 ms 的取值显示 0.0 ms。只作数量级与相对比较，不作逐帧精确计时。

## 复现

```bash
# 求帧耗时（200 次采样取 p50/p99/max；默认跑 examples/m0-stress.json 与 examples/m2-handover.json）
node scripts/analyze.mjs
node scripts/analyze.mjs --synthetic 2000:200 --synthetic 10000:500   # 加上本页 2000 / 10000 keys 两行合成 IR
node scripts/analyze.mjs --synthetic 10000:500 --emit .tmp-ir        # 合成 IR 落盘（可 python scripts/check-ir.py 校验）
node scripts/analyze.mjs --json                                       # JSON 输出（回归对比）

# 浏览器端绘制耗时（Edge/Chrome headless，CDP；--html 只用来提供 EvolveCore / EvolvePaint 全局；需 Node >= 22，用内置 WebSocket）
node scripts/bench-paint.mjs --html examples/out/va-attribution.html --ir examples/va-attribution.json --ir examples/m0-stress.json --frames 60

# 体积
node scripts/build.js <ir.json> <outdir>
python scripts/check-artifact.py <outdir>/<name>.html --tier stress
```

> 注：本页上半部的求帧数字来自 Node 22.23；`analyze.mjs` 在 Node v24.21 复跑（`--synthetic 2000:200 --synthetic 10000:500`）得到同量级：stress 0.28 / 2000 keys 1.08 / 10000 keys 4.83 ms（p50），p99 0.73 / 1.84 / 6.65 ms。换了机器与 Node 版本数字会浮动，判据看量级，不锁死单次数值。

## 待办（转 P2/P4）

- 若真实场景需要 ≥5000 keys 单文件，需要新的压缩层（例如把 `x/y/w/h` 列存为 typed array 再 base64、或对 FrameDesc 而非 IR 做编码）；
- ~~未测浏览器端 `paintCanvas` 绘制耗时~~ —— 已由 `scripts/bench-paint.mjs` 补测（见上，非瓶颈）；真实 GPU/低端设备上的合成耗时仍未测（headless 软件光栅不含 present）。
