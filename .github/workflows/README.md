# CI 与发布流程

三个 workflow，职责互不重叠：

| 文件 | 触发 | 职责 |
| --- | --- | --- |
| `ci.yml` → `gates` | push(master/tag)、PR、手动 | 双 OS 跑完整六步门禁 + 单元测试 |
| `ci.yml` → `compat` | 同上 | 仅 ubuntu：环境信息 + IR 校验 + 单测，覆盖 Node 18/22 |
| `release.yml` | push tag `v*`、`workflow_dispatch`（指定 tag） | 在 tag 自身代码上构建全部样例，创建/更新 GitHub Release 并上传产物 |

## 矩阵意图

`gates` 矩阵为 `ubuntu-latest` × `windows-latest`（Node 20 固定），两端都跑**同一套完整六步**：

1. IR 校验（5 份合法样例）
2. 非法 IR 必须被拒绝（6 例）
3. 构建 5 个样例（`--animated-svg`）
4. toy 档体积门禁
5. stress 档体积门禁
6. **产物确定性校验**（`git diff --quiet -- examples/out`）
7. 单元测试（M0–M4 全量）

第 6 步是**跨平台逐字节一致性**的证明：两个 OS 各自用当前内核重建产物，重建结果都必须与仓库提交的 `examples/out/` 逐字节相同。任一端出现换行符、浮点格式化、压缩/排序差异，`git diff` 立刻变红。因此不需要额外的「跨平台对比」job，也不需要上传两端产物做 diff。

`compat` 矩阵只覆盖 `node: [18, 22]`（ubuntu），因为引擎版本兼容属于语言层问题，与平台字节一致性正交；只跑 IR 校验与单测，避免四倍重复的构建成本。

## Release 的触发与产物来源

- 触发：推送形如 `v*` 的 tag，或在 Actions 页面手动运行 `release.yml` 并填入 `tag`。
- `checkout` 使用 `fetch-depth: 0`，随后 `git checkout --detach refs/tags/<tag>` 并断言 `HEAD` 等于该 tag 的 commit，确保构建用的是 **tag 自身代码**，而不是默认分支的最新提交。
- 样例列表从 `examples/*.json` 自动发现（排除 `m1-invalid/`），因此新增样例无需改 workflow。
- 门禁：toy 档（`m0-stress` 按其 stress 档预算）。
- 发布：`gh release view` 判断是否已存在 —— 不存在则 `gh release create --verify-tag`，存在则 `gh release edit` 更新说明，最后统一 `gh release upload ... --clobber` 覆盖同名产物，因此可安全重跑。
- 仅使用官方 action（`actions/checkout`、`setup-node`、`setup-python`），签名由 `secrets.GITHUB_TOKEN` 提供（权限 `contents: write`）。

## 本地复现 CI

在仓库根目录用 Git Bash（Windows）或 bash（Linux/macOS）执行，等价于 `gates` 的六步：

```bash
# 环境信息
node --version && python --version

# 1. IR 校验
for f in examples/m0-minimal.json examples/m0-stress.json \
         examples/m1-hierarchy.json examples/m1-link.json \
         examples/m2-handover.json; do python scripts/check-ir.py "$f"; done

# 2. 非法 IR 必须被拒
for f in examples/m1-invalid/*.json; do
  python scripts/check-ir.py "$f" >/dev/null 2>&1 && echo "未拒绝: $f" || echo "拒绝: $f"
done

# 3. 构建
for n in m0-minimal m1-hierarchy m1-link m2-handover va-attribution; do
  node scripts/build.js "examples/$n.json" examples/out --animated-svg
done

# 4. toy 门禁
for n in m0-minimal m1-hierarchy m1-link m2-handover va-attribution; do
  python scripts/check-artifact.py "examples/out/$n.html" --tier toy
done

# 5. stress 门禁
d=$(mktemp -d); command -v cygpath >/dev/null && d=$(cygpath -w "$d")
node scripts/build.js examples/m0-stress.json "$d"
python scripts/check-artifact.py "$d/m0-stress.html" --tier stress

# 6. 产物确定性（必须无输出）
git diff --quiet -- examples/out && echo "产物与内核一致"

# 7. 单测
python -m unittest discover -s tests -v
```

模拟 release 的构建（只构建、不发布）：

```bash
for f in examples/*.json; do
  case "$f" in examples/m1-invalid/*) continue ;; esac
  node scripts/build.js "$f" examples/out --animated-svg
done
git diff --quiet -- examples/out && echo "与 tag 代码一致"
```

校验 workflow 语法（需 PyYAML，`pip install pyyaml`）：

```bash
python -c "import yaml; [yaml.safe_load(open(f,encoding='utf-8')) for f in ['.github/workflows/ci.yml','.github/workflows/release.yml']]; print('yaml ok')"
```

## 已知风险（Windows 矩阵）

- `build.js` 内部 `spawnSync('python')`，ENOENT 时回退 `python3`；GitHub 的 `setup-python` 会提供 `python`，但若 PATH 只剩 Windows Store 的 `python3` 占位符，回退会失败。矩阵里已显式 `setup-python` 规避。
- 所有脚本 step 都显式声明 `shell: bash`，避免 Windows 默认 PowerShell 导致 `for` / `mktemp` 语义不同。
- `mktemp -d` 返回 MSYS 路径（`/tmp/...`）；步骤内用 `cygpath -w` 转成原生路径再传给 node/python，规避盘符不一致。
- 换行符：`.gitattributes` 已设 `* text=auto eol=lf`，Windows runner 上 `core.autocrlf=true` 也不会让 `examples/out` 变成 CRLF，否则第 6 步会误报。
