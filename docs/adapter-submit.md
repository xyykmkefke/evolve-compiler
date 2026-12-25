# 外部 IR 语料投稿指南（给外部 Adapter 作者）

> 本仓库的回归语料里目前只有**一份**来自外部 Adapter 的真实 IR（table-diff → orders，见
> `tests/fixtures/external/`）。语料越多，「我们的编译器吃得下别人的 IR」越可信——
> 这就是 `docs/research/同行学习.md` 第 3 条（外部标准语料回归）的落实方式。
> 投稿 = 一个 PR，带 3 个文件 + 一个常量块，标准流程见下。

## 你要交什么（4 件）

| # | 文件 | 说明 |
| --- | --- | --- |
| 1 | `tests/fixtures/external/<domain>-<name>.ir.json` | 你的 Adapter 产出的 IR，**逐字节**（不要美化/重排） |
| 2 | `tests/fixtures/external/<domain>-<name>.svg` | 用本仓库 `build.js` 现算的 `t=0` 静态 SVG，作**冻结黄金样本** |
| 3 | `tests/fixtures/external/PROVENANCE.md` 追加一节 | 来源、sha256、字节数、规模（units / keys / styles）、外部输入指纹（如 `orders-old.csv` 的 sha256） |
| 4 | `tests/test_external_corpus.py` 追加 6 项用例（或复制一份 `tests/test_external_corpus2.py`） | 见下面的「六项标准」 |

## 六项标准（`tests/test_external_corpus.py` 的套路）

1. **来源锁**：文件的 sha256 / 字节数 / 规模常量（units / keys / styles）全部硬编码，任何改动都会红
2. **旧 IR 兼容**：现行 schema v1.4 的校验器必须接受你的 IR（你的 Adapter 可能是按旧 schema 写的）
3. **构建 + 门禁**：`build.js --animated-svg` 出三件，`check-artifact.py --tier toy` 通过（预算不放宽）
4. **确定性**：构建两次，三件逐字节一致
5. **黄金样本**：t=0 静态 SVG 与冻结的 `.svg` 逐字节相等
6. **语义抽查**：在某个时刻看 FrameDesc（例如「删除行不可见、新增行压暗可见」）

## 提交前自查

```bash
node scripts/adapter-conformance.mjs <your.ir.json>            # 5 项：校验 / 幂等 / 构建 / 门禁 / 确定性
python -m unittest tests.test_external_corpus -v                # 若你已加用例
node scripts/check-docs.mjs                                      # 文档守卫（六项）
```

## 我们怎么审

- **不评判内容**：不要求你的 IR「好看」或「有代表性」，只要求真实（真 Adapter 产出）与可复现（有来源指纹）
- **不进 npm 包**：`tests/` 在 `tools/pack-check.mjs` 的 FORBIDDEN 里 → 语料不会进包
- **不内置领域代码**：如果你想要一个可运行的小 Adapter 示例，参考 [docs/adapter-hello-world.md](adapter-hello-world.md)
- **可以匿名**：来源写「某私有项目的 Adapter」+ 外部输入 sha256 即可；不想公开输入就只给 IR

## 为什么值得投

- 你的 IR 会被 `check-docs.mjs` / CI 永久回归——**下次别人改 core，你的 Adapter 不会悄悄坏掉**
- 语料是「领域无关」最硬的证据：三种领域之外再多一个，最直接

## 附：现有语料（样例）

| 语料 | 来源 | 规模 | 落在哪里 |
| --- | --- | --- | --- |
| `table-diff-orders.ir.json` | table-diff 外部 Adapter（`docs/research/M2-外部Adapter接入.md`） | 18 units / 55 keys / 5 styles | `tests/fixtures/external/` |

> 投稿不成功也不影响使用：你的 Adapter 照样可以自跑 `adapter-conformance.mjs`，那是你自己的门禁。