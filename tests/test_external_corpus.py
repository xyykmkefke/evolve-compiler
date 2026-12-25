#!/usr/bin/env python3
"""外部语料回归：一份真实外部 Adapter 产出的 IR（table-diff → orders），不是自己造的样例。

夹具逐字节来自外部内容目录（见 `tests/fixtures/external/PROVENANCE.md`；本仓库只放数据、不放领域代码），
用途是回归而非 demo：它代表「别人写出来的 IR 长什么样」——schema v1.2 时代的字段组合。

覆盖：
  - 夹具完整性：sha256 / 字节数 / 规模常量锁定（换语料要显式改常量）
  - 现行校验器（schema v1.4）接受这份 v1.2 时代的外部 IR（向后兼容）
  - 构建三件出齐；HTML 过 toy 档门禁；anim SVG 49 帧
  - 两次构建逐字节一致（确定性）
  - t=0 静态 SVG 与冻结的黄金样本逐字节一致
  - t=1200 语义抽查：删除行不可见、新增行压暗可见、变更行五格 opacity=1、连线 0.5

依赖 Python 标准库 + Node（调用唯一真相源）。
运行：python -m unittest discover -s tests -v
"""
import hashlib
import json
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "tests" / "fixtures" / "external"
IR = FIXTURES / "table-diff-orders.ir.json"
SVG0 = FIXTURES / "table-diff-orders.svg"
BUILD = ROOT / "scripts" / "build.js"
CHECK_IR = ROOT / "scripts" / "check-ir.py"
CHECK_ART = ROOT / "scripts" / "check-artifact.py"
CORE = ROOT / "src" / "core" / "render.js"
NAME = "table-diff-orders.ir"

# 来源锁（与 tests/fixtures/external/PROVENANCE.md 一致）
IR_SHA = "9ffafd3e8d52c6c2bdb4bfaa6bfd7d37fe3a4fad7f18b181478dc82769acee70"
IR_BYTES = 11011
SVG_SHA = "5f5c6966dfa3b65d81c5e686af53f053f2f85a0628a122ceae6f1c4bedaf0d33"
SVG_BYTES = 1083
UNITS, KEYS, STYLES = 18, 55, 5
FRAMES = 49


def build(outdir: Path) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["node", str(BUILD), str(IR), str(outdir), "--animated-svg"],
        cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")


def node_eval(script: str, extra: dict = None) -> str:
    for name, value in (extra or {}).items():
        script = script.replace(name, json.dumps(value))
    r = subprocess.run(["node", "-e", script], cwd=str(ROOT),
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError(f"node 失败: {r.stderr}")
    return r.stdout.strip()


class ExternalCorpusTests(unittest.TestCase):
    def test_fixture_provenance_locked(self):
        """夹具与来源锁一致：sha256 / 字节数 / 规模（18 units / 55 keys / 5 styles）。"""
        self.assertTrue(IR.exists(), f"缺夹具: {IR}")
        self.assertTrue(SVG0.exists(), f"缺黄金样本: {SVG0}")
        raw = IR.read_bytes()
        self.assertEqual(len(raw), IR_BYTES)
        self.assertEqual(hashlib.sha256(raw).hexdigest(), IR_SHA)
        svg = SVG0.read_bytes()
        self.assertEqual(len(svg), SVG_BYTES)
        self.assertEqual(hashlib.sha256(svg).hexdigest(), SVG_SHA)
        ir = json.loads(raw.decode("utf-8"))
        self.assertEqual((len(ir["units"]), len(ir["keys"]), len(ir["styles"])),
                         (UNITS, KEYS, STYLES))
        self.assertEqual((ir["v"], ir["w"], ir["h"], ir["dur"], ir["fps"]),
                         (1, 570, 180, 1600, 30))

    def test_check_ir_accepts_external_v12_era_ir(self):
        """schema v1.4 的校验器必须继续接受这份 v1.2 时代的外部 IR（向后兼容）。"""
        r = subprocess.run(["python", str(CHECK_IR), str(IR)], cwd=str(ROOT),
                           capture_output=True, text=True, encoding="utf-8", errors="replace")
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("unit", r.stdout)
        self.assertIn("key", r.stdout)

    def test_builds_three_artifacts_and_passes_toy_gate(self):
        """外部语料构建出 HTML / 静态 SVG / SMIL 动画 SVG，HTML 过 toy 档门禁（预算不放宽）。"""
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            r = build(out)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            for ext in (".html", ".svg", ".anim.svg"):
                self.assertTrue((out / (NAME + ext)).is_file(), f"缺产物 {NAME}{ext}")
            g = subprocess.run(
                ["python", str(CHECK_ART), str(out / (NAME + ".html")), "--tier", "toy"],
                cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")
            self.assertEqual(g.returncode, 0, g.stdout + g.stderr)
            anim = (out / (NAME + ".anim.svg")).read_text(encoding="utf-8")
            self.assertEqual(len(re.findall(r'id="evolve_f_\d+"', anim)), FRAMES)

    def test_build_is_deterministic(self):
        """同一份外部 IR 构建两次，三件产物逐字节一致（确定性）。"""
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            ra, rb = build(Path(a)), build(Path(b))
            self.assertEqual(ra.returncode, 0, ra.stdout + ra.stderr)
            self.assertEqual(rb.returncode, 0, rb.stdout + rb.stderr)
            for ext in (".html", ".svg", ".anim.svg"):
                self.assertEqual((Path(a) / (NAME + ext)).read_bytes(),
                                 (Path(b) / (NAME + ext)).read_bytes(), ext)

    def test_static_svg_matches_frozen_golden(self):
        """t=0 静态 SVG 与冻结黄金样本逐字节一致（外部语料的 FrameDesc → paintSVG 没漂）。"""
        with tempfile.TemporaryDirectory() as d:
            r = build(Path(d))
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertEqual((Path(d) / (NAME + ".svg")).read_bytes(), SVG0.read_bytes())

    def test_semantics_at_t1200(self):
        """t=1200 语义抽查：删除行不可见、新增行压暗可见、变更行五格 opacity=1、连线 0.5。"""
        script = r"""
          const fs = require('fs');
          const core = require(__CORE__);
          const ir = JSON.parse(fs.readFileSync(__IR__, 'utf8'));
          const f = core.renderFrame(ir, 1200);
          const out = {};
          for (const u of f.units) out[u.id] = { opacity: u.opacity, visible: u.visible };
          console.log(JSON.stringify(out));
        """
        units = json.loads(node_eval(script, {"__CORE__": str(CORE), "__IR__": str(IR)}))

        self.assertFalse(units["a_row_1004"]["visible"], "删除行 a_row_1004 应不可见")
        self.assertEqual(units["a_row_1004"]["opacity"], 0)

        self.assertTrue(units["b_row_1005"]["visible"], "新增行 b_row_1005 应可见")
        self.assertAlmostEqual(units["b_row_1005"]["opacity"], 0.35, delta=0.02)

        changed = ["b_1001_id", "b_1001_customer", "b_1001_amount", "b_1001_status", "b_1001_region"]
        for cid in changed:
            self.assertEqual(units[cid]["opacity"], 1, f"变更行单元 {cid} 应 opacity=1")
        for cid in ["a_row_1002", "a_row_1003", "b_row_1002", "b_row_1003"]:
            self.assertAlmostEqual(units[cid]["opacity"], 0.35, delta=0.02, msg=f"非变更行 {cid} 应被压暗")

        self.assertTrue(units["lk_1001_amount"]["visible"])
        self.assertAlmostEqual(units["lk_1001_amount"]["opacity"], 0.5, delta=0.02,
                               msg="连线 lk_1001_amount 在 t=1200 应淡入中 0.5")


if __name__ == "__main__":
    unittest.main()