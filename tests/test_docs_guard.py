#!/usr/bin/env python3
"""文档守卫（scripts/check-docs.mjs）自测 —— 判据本身也要有判据。

此前守卫抓漂移全靠手工 sed 注入再还原（做完就没了）；这里把它固化成回归测试：
  - 在一个「干净」的临时最小仓库上跑 `--root`，六项必须全过、exit 0
  - 分别注入漂移（package.json 版本 / 测试计数 / Action 版本 / CLI help schema /
    CONTRIBUTING schema / STATUS 快照头 schema 与计数 / ROADMAP 基线版本 / 断链），
    守卫必须非零退出且输出点名问题

断言锁契约（「能抓这类漂移」），不锁输出全文。
运行：python -m unittest discover -s tests -v
"""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GUARD = ROOT / "scripts" / "check-docs.mjs"


def write(root: Path, rel: str, text: str) -> None:
    p = root / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")


def run_guard(root: Path) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["node", str(GUARD), "--root", str(root)],
        capture_output=True, text=True, encoding="utf-8", errors="replace")


def build_fixture(root: Path) -> None:
    """最小仓库骨架：六项检查全部有对象可查，且都正确。"""
    write(root, "package.json",
          json.dumps({"name": "evolve-compiler", "version": "1.4.0"}, indent=2) + "\n")
    write(root, "README.md", (
        "# evolve-compiler\n\n"
        "状态：v1.4.0 · schema v1.4（1/1 测试）。\n\n"
        "```yaml\n"
        "- uses: x/evolve-compiler/.github/actions/evolve-build@v1.4.0\n"
        "```\n\n"
        "```bash\n"
        "npx evolve-compiler@1.4.0 build a.json out\n"
        "python -m unittest discover -s tests -v   # 全量测试（1 项）\n"
        "```\n"))
    write(root, "CONTRIBUTING.md", (
        "# 开发流程\n\n"
        "| 1 | IR 校验 | schema v1.4 |\n"
        "| 5 | 单元测试 | 当前 1 个用例 |\n"))
    write(root, "STATUS.md", (
        "# STATUS\n\n"
        "> 当前状态快照 · 2026-12-25（tag `v1.4.0` + npm `evolve-compiler@1.4.0`，"
        "1/1 测试，CI 全绿，schema v1.4）\n"))
    write(root, "docs/ROADMAP.md", (
        "# ROADMAP\n\n"
        "> 更新：2026-12-25 · 基线：`v1.4.0`（schema v1.4，1/1 测试，npm 已发布，CI 全绿）\n\n"
        "正文：编译器侧已闭环，1 项测试、六项门禁。\n"))
    write(root, "docs/decisions/0001-fixture.md", "# ADR-0001 夹具\n\n正文。\n")
    write(root, "src/ir/schema.md", "# Keyed Frame Sequence IR · Schema v1.4\n\n> 契约\n")
    write(root, "bin/evolve-compiler.js", (
        "// CLI\n"
        "const HELP = [\n"
        "  '      仅校验 IR，符合 schema v1.4（兼容 v1.1/v1.2/v1.3）。',\n"
        "];\n"))
    write(root, "scripts/check-ir.py",
          '"""IR 校验门禁（schema v1.4，兼容 v1.1/v1.2/v1.3）。失败即非零退出。"""\n')
    write(root, "tests/test_sample.py",
          "import unittest\n\n\nclass T(unittest.TestCase):\n    def test_a(self):\n        pass\n")

    git = ["git", "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid"]
    subprocess.run(["git", "init", "-q"], cwd=root, check=True)
    subprocess.run(git + ["add", "-A"], cwd=root, check=True)
    subprocess.run(git + ["commit", "-q", "-m", "init"], cwd=root, check=True)
    subprocess.run(["git", "tag", "v1.4.0"], cwd=root, check=True)


class DocsGuardTests(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        build_fixture(self.root)

    def tearDown(self):
        self._tmp.cleanup()

    def assertDriftCaught(self, needle: str):
        r = run_guard(self.root)
        self.assertNotEqual(r.returncode, 0, f"守卫应失败但通过了：\n{r.stdout}")
        self.assertIn(needle, r.stdout, f"输出未点名「{needle}」：\n{r.stdout}")

    def test_clean_fixture_passes_all_six(self):
        r = run_guard(self.root)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("6 项检查全部通过", r.stdout)

    def test_package_version_drift_caught(self):
        p = self.root / "package.json"
        p.write_text(p.read_text(encoding="utf-8").replace("1.4.0", "1.5.0"), encoding="utf-8")
        self.assertDriftCaught("package.json version=1.5.0")

    def test_readme_test_count_drift_caught(self):
        p = self.root / "README.md"
        p.write_text(p.read_text(encoding="utf-8").replace("全量测试（1 项）", "全量测试（7 项）"),
                     encoding="utf-8")
        self.assertDriftCaught("声称 7 个测试用例")

    def test_readme_action_version_drift_caught(self):
        p = self.root / "README.md"
        p.write_text(p.read_text(encoding="utf-8").replace("evolve-build@v1.4.0", "evolve-build@v1.0.0"),
                     encoding="utf-8")
        self.assertDriftCaught("Action 引用 @v1.0.0")

    def test_cli_help_schema_drift_caught(self):
        p = self.root / "bin" / "evolve-compiler.js"
        p.write_text(p.read_text(encoding="utf-8").replace(
            "符合 schema v1.4（兼容 v1.1/v1.2/v1.3）", "符合 schema v1.3（兼容 v1.1/v1.2）"),
            encoding="utf-8")
        self.assertDriftCaught("--help 写「符合 schema v1.3」")

    def test_contributing_schema_drift_caught(self):
        p = self.root / "CONTRIBUTING.md"
        p.write_text(p.read_text(encoding="utf-8").replace("schema v1.4", "schema v1.1"),
                     encoding="utf-8")
        self.assertDriftCaught("CONTRIBUTING.md")

    def test_status_snapshot_count_drift_caught(self):
        p = self.root / "STATUS.md"
        p.write_text(p.read_text(encoding="utf-8").replace("1/1 测试", "7/7 测试"), encoding="utf-8")
        self.assertDriftCaught("快照头测试计数 7/7")

    def test_status_snapshot_schema_drift_caught(self):
        p = self.root / "STATUS.md"
        # v1.5.0 时快照头漏改成 v1.4，六项守卫全过——这条守住该盲区
        p.write_text(p.read_text(encoding="utf-8").replace("schema v1.4", "schema v1.3"),
                     encoding="utf-8")
        self.assertDriftCaught("STATUS.md:3 快照头写作 schema v1.3")

    def test_roadmap_baseline_tag_drift_caught(self):
        p = self.root / "docs" / "ROADMAP.md"
        p.write_text(p.read_text(encoding="utf-8").replace("基线：`v1.4.0`", "基线：`v1.3.0`"),
                     encoding="utf-8")
        self.assertDriftCaught("基线 v1.3.0")

    def test_readme_status_line_drift_caught(self):
        p = self.root / "README.md"
        p.write_text(p.read_text(encoding="utf-8").replace("状态：v1.4.0", "状态：v1.3.0"),
                     encoding="utf-8")
        self.assertDriftCaught("状态行 v1.3.0")

    def test_roadmap_prose_test_count_drift_caught(self):
        p = self.root / "docs" / "ROADMAP.md"
        p.write_text(p.read_text(encoding="utf-8").replace("1 项测试", "9 项测试"), encoding="utf-8")
        self.assertDriftCaught("写作 9 项测试")

    def test_control_char_in_body_caught(self):
        p = self.root / "STATUS.md"
        # 模拟「路径里的反斜杠被转义写坏」：写进一个换页符
        p.write_text(p.read_text(encoding="utf-8").replace("当前状态快照", "当前" + chr(12) + "状态快照", 1),
                     encoding="utf-8")
        self.assertDriftCaught("含不可见控制字符 U+000C")

    def test_broken_relative_link_caught(self):
        p = self.root / "README.md"
        p.write_text(p.read_text(encoding="utf-8") + "\n见 [文档](docs/nope.md)。\n",
                     encoding="utf-8")
        self.assertDriftCaught("链接目标不存在")


if __name__ == "__main__":
    unittest.main()
