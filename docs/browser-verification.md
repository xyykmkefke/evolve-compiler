# 真实浏览器验收（T0.1）

> 日期：2026-12-25 · 浏览器：Microsoft Edge 159.0.4402.78（headless）· 脚本：`scripts/browser-verify.mjs`
> 结论：**9/9 通过**，并抓到并修掉两个真实缺陷（此前只在 DOM stub 里测过，两个都没被发现）。

## 为什么做

M0–M4 的 K5/L4/V1 全部用 DOM stub 验证：stub 能证明「代码不抛异常」，但证明不了「画面真的出现」。这份验收把产物放进真浏览器渲染，用截图哈希做判据。

## 怎么跑

```bash
node scripts/browser-verify.mjs            # 自动找 Edge / Chrome，输出到 .tmp-browser/
node scripts/browser-verify.mjs --browser "C:/Program Files/.../chrome.exe" --out <dir>
```

零 npm 依赖，靠 `--headless=new --screenshot --virtual-time-budget` 驱动。浏览器未安装时以退出码 2 明确报告「无法验证」，不假装通过。

## 结果

| 项 | 判据 | 结果 |
| --- | --- | --- |
| `m0-minimal.html` 渲染 | 截图 > 3 KB 且非空白 | PASS（3646 B） |
| `va-attribution.html` 渲染 | 同上 | PASS（3116 B） |
| `m1-link.html` 渲染 | 同上 | PASS（10731 B） |
| 三个 `.anim.svg` 渲染 + SMIL 结构 | 首帧可渲染、帧组 ≥2、`<set>` ≥2 | PASS（61/97/31 帧组） |
| 宿主 CSS 注入隔离 | 注入前后截图**逐字节一致** | PASS（两个样例） |
| 同页两个产物共存 | 两幅画面上下排列、不互相覆盖 | PASS（6873 B） |

证据：`docs/browser-verification/` 下 4 张截图 + `report.json`。

## 抓到的两个真实缺陷

### 1. 产物 HTML 没有 `<body>` → canvas 被插进 `<head>`，页面全白
`runtime` 原来这样挂载：

```js
var here = document.currentScript;
if (here && here.parentNode) here.parentNode.insertBefore(host, here);  // head 里也照插
```

产物 HTML 是 `<!doctype html><meta charset="utf-8">` + 三个 `<script>`，没有显式 `<body>`，浏览器把 script 放进 `<head>`，于是 host（含 canvas）落在 head 里 —— **head 内容不渲染，页面纯白 1943 B**。

修复（`src/exporters/html.js`）：
- 产物输出显式 `<body>`；
- 挂载逻辑加判断：`parent.tagName === 'HEAD'` 时改挂 `document.body`，body 尚未解析则退回 `document.documentElement`。

### 2. 宿主可继承属性穿透：`letter-spacing` 影响组件内文字
注入 `*{letter-spacing:0.6px}` 后截图差 7 字节（按钮文字字距变大）。`:host{all:initial}` 没能挡住这个继承属性（`all` 对可继承属性的重置行为与预期不一致）。

修复：在组件样式 `[data-evolve]` 上显式重置 `letter-spacing`/`word-spacing`/`text-transform`/`font-variant`/`text-align`。修复后注入前后截图逐字节一致。

## 仍未验证 / 已知限制

1. **SMIL 时间推进未自动验证**：headless 下 `--virtual-time-budget` 不推进 SMIL 时钟（三档虚时画面完全相同，实测）。当前只验证「首帧渲染 + 结构完整」。**人工确认方法**：浏览器打开 `examples/out/*.anim.svg`，画面应在数秒内按帧切换。
2. ~~**真实视频编码未验证**~~ —— 已补测（T0.2）：headless 下用 CDP 驱动 `recordVideo` 与 WebCodecs+mediabunny 两条路径真实编码并落盘，容器回读 + FFmpeg 外部解码见 `docs/research/T0.2-视频实测.md`（本页 9/9 的截图验收不包含视频）。
3. 仅在 Edge(Chromium) 验证；Firefox/Safari 未测。
4. 截图哈希相同 ≠ 像素级跨引擎一致（本就不作生死线，见 ADR-0002）。

## 补测：HiDPI 后备缓冲（`scripts/verify-dpr.mjs`，2026-12-25）

本页 9/9 的截图验收是在默认 device scale factor = 1 下跑的；HiDPI 屏上 canvas 被 CSS 放大发虚的风险
由单独的 CDP 核验覆盖（`node scripts/verify-dpr.mjs`，零依赖，需 Node ≥ 22 与 Edge/Chrome）：

| device scale factor | devicePixelRatio | canvas 后备缓冲 | canvas CSS 尺寸 |
| --- | --- | --- | --- |
| 1 | 1 | 640×380 | 640px × 380px |
| 2 | 2 | **1280×760** | 640px × 380px |

断言：`canvas.width == CSS 宽 × dpr`、`canvas.height == CSS 高 × dpr`、CSS 尺寸始终等于 IR 的 `w/h`。
closed shadow root 外部取不到 canvas，核验在导航前把 `attachShadow` 包一层记录 shadowRoot（只为本核验，不改产物）。
dpr 封顶 2×（3× 手机不爆内存），1× 时与旧行为逐字段一致（“旧行为”由 `tests/test_m0.py` 的 stub 单测锁定）。
