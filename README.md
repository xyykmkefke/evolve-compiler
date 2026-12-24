# evolve-compiler

> 通用的「过程演进动画」编译器：把任意前后状态序列编译成可交互、零门槛、可嵌入的演示产物。

**状态：立项（M0 未开始） · 本地优先 · 零第三方运行时依赖 · 单文件产物**

---

## 一句话定位

输入一份 **Keyed Frame Sequence（IR）**，经确定性帧内核 `renderFrame(ir, t)` 做 keyed 对齐插值与聚焦压暗，输出单文件 HTML / SVG / MP4 / GIF。

- **工具本身不认识任何领域**：不解析代码、不解析表格、不解析内存。
- **具体性由接入的 Adapter 注入**：代码 / 表格 / 内存 / 协议各自产出符合 `src/ir` schema 的 JSON。
- **产物可嵌入、可单步、可回放、零依赖**：打开即播，Shadow DOM 隔离，目标 `<30KB`。

## 为什么存在

"把看不见的变化过程演出来"是技术演示最抓人的形态，但现有工具要么锁死在代码领域（Shiki Magic Move、Code Hike、Snappify），要么是重型渲染/编辑器（Lottie 创作端、Remotion、Manim、Motion Canvas）。**通用过程演进动画编译器**这一生态位目前空白（见 `docs/research/技术基线.md`）。

本仓库只做这一层通用编译器，Adapter 属于各内容仓库，产物是生成物而非仓库。

## 边界（单一职责）

| 做 | 不做 |
| --- | --- |
| 定义并校验 IR schema | 解析具体语言 / 格式 |
| `renderFrame(ir, t)` 确定性帧内核 | 内置业务样例数据 |
| keyed 对齐插值 / 聚焦压暗 / 时间轴回放 | 在线编辑器、账号、模板库 |
| 多后端导出（HTML 优先） | 托管、CI 流水线服务 |

## 架构

```
内容仓库 + 薄 Adapter ──IR──▶ [ ir/ → core/ → exporters/ ] ──▶ 产物
                                       │
                                    player/（嵌入运行时）
```

- `src/ir` — Keyed Frame Sequence schema 与校验器（唯一契约）
- `src/core` — `renderFrame(ir, t)` 纯函数帧内核 + keyed 插值 / 聚焦
- `src/exporters` — HTML(Shadow DOM) / SVG / MP4 / GIF，共享 `core`
- `src/player` — 可嵌入 `<script>` 运行时，只带 IR 数据

## 快速开始

尚未进入 M0，当前无可执行代码。首个可运行闭环见 `docs/M0-验证.md`。

```bash
# 计划中的 M0 验收命令
python scripts/check-ir.py examples/m0-minimal.json
```

## 开发流程

见 [CONTRIBUTING.md](./CONTRIBUTING.md)。架构决策见 `docs/decisions/`，里程碑见 `docs/M0-验证.md` 与 [STATUS.md](./STATUS.md)。

## 技术基线

四路独立调研（开源项目 / 论文 / 技术可行性 / 生态位）与对既有报告的纠错裁决，见 `docs/research/技术基线.md`。

## License

MIT
