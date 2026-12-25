# 外部语料夹具 · PROVENANCE

> 这里放的是**一份真实的、由外部 Adapter 产出的 IR**，逐字节复制，只作回归用。
> 不是本仓库的 demo / 样例（那在 `examples/`），不进 npm 包（`tools/pack-check.mjs` 的 FORBIDDEN 含 `tests/`），
> 也不算领域代码（CONTRIBUTING §4：本仓库不 import 领域库、不做领域解析；这里是数据，不是代码）。

## 来源

| 项 | 值 |
| --- | --- |
| IR（本目录 `table-diff-orders.ir.json`） | sha256 `9ffafd3e8d52c6c2bdb4bfaa6bfd7d37fe3a4fad7f18b181478dc82769acee70`，11011 B |
| t=0 静态 SVG（本目录 `table-diff-orders.svg`，冻结黄金样本） | sha256 `5f5c6966dfa3b65d81c5e686af53f053f2f85a0628a122ceae6f1c4bedaf0d33`，1083 B |
| 原始位置 | `C:/Users/ASUS/Desktop/project/老项目推进/adapters/fixtures/orders.ir.json`（外部内容目录，不在本仓库） |
| Adapter | `老项目推进/adapters/table-diff-adapter.js`（外部，Node 零依赖，复用本仓库 `gridLayout`） |
| 数据源 | `table-diff` v0.1.0 `--key id --format json` 输出 + `orders-old.csv` / `orders-new.csv` |
| 产出日期 | 2026-12-24（schema v1.2 时代） |
| 规模 | 18 units / 55 keys / 5 styles，画布 570×180，`dur=1600`，`fps=30` |

外部输入文件的 sha256（未入库，只记指纹备查）：

- `orders-old.csv` 106 B `d5f88dde89661b9338d277a10b3db2ac4f70d64a14a2937cca37eb7f378d5ba6`
- `orders-new.csv` 129 B `3144d2caa5f746a1743d11cce4b9a37d24c04f952b134a11028a1b8bf4a736c8`
- `orders.diff.json` 639 B `b2952487ca03bea3688e3c7acf7d3fe1297904f0a8661f0b11f287bcda65536a`

## 这份语料代表什么

这是**唯一一份不是我们自己造的**真实输入：真实 diff 工具 → 外部 Adapter → IR。
它比 `examples/` 里的自有样例更能代表「别人写出来的 IR 长什么样」：
多一个 `v1.2` 时代的字段组合（没有 `w`/`h`、没有 `fill`/`stroke`），字段由外部 Adapter 自己拼。

`tests/test_external_corpus.py` 用它做回归：校验 / 三件构建 / toy 档体积门禁 / 两次构建确定性 /
t=0 静态 SVG 与冻结黄金样本逐字节一致 / t=1200 的语义抽查。

## 更换语料时

改这两个文件 + 把 `tests/test_external_corpus.py` 顶部的 sha256 常量、规模常量、黄金样本一起改；
不要只换文件不改常量（夹具完整性测试会拦）。