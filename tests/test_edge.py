#!/usr/bin/env python3
"""IR 边界样例库测试（`examples/edge/` 与 `examples/edge-invalid/`）。

合法边界样例：校验器必须通过；`renderFrame` 在 t ∈ {0, dur/2, dur} 不抛异常、
两次 `canonical` 一致且无 NaN/Infinity；`build.js` 能在临时目录构建（绝不写
`examples/out/`）；toy 档产物门禁通过（预算不放宽）。

非法边界样例：`check-ir.py` 必须非零退出且输出非空错误。

运行：python -m unittest tests.test_edge -v
依赖：Python 标准库 + Node（调用唯一真相源）。

Windows 注意：所有 subprocess 都带 text/encoding/errors，否则中文错误信息会
在 charmap 控制台下抛 UnicodeDecodeError（曾出现过的坑）。
"""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EDGE = ROOT / "examples" / "edge"
EDGE_INVALID = ROOT / "examples" / "edge-invalid"
CORE = ROOT / "src" / "core" / "render.js"
CHECK_IR = ROOT / "scripts" / "check-ir.py"
CHECK_ARTIFACT = ROOT / "scripts" / "check-artifact.py"
BUILD = ROOT / "scripts" / "build.js"

SUBPROCESS_KW = dict(capture_output=True, text=True, encoding="utf-8", errors="replace")


def run(cmd, **kw):
    opts = dict(SUBPROCESS_KW)
    opts.update(kw)
    return subprocess.run(cmd, cwd=str(ROOT), **opts)


def edge_files():
    return sorted(EDGE.glob("*.json"))


def invalid_files():
    return sorted(EDGE_INVALID.glob("*.json"))


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


# 在 Node 侧求帧：三时刻各求两次，比对 canonical，并检查数值全为有限值。
RENDER_SCRIPT = r"""
const core = require(process.argv[1]);
const fs = require('fs');
const ir = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const times = [0, ir.dur / 2, ir.dur];
const report = [];
const bad = [];
for (const t of times) {
  const a = core.canonical(core.renderFrame(ir, t));
  const b = core.canonical(core.renderFrame(ir, t));
  if (a !== b) bad.push('canonical 两次不一致 @t=' + t);
  const frame = JSON.parse(a);
  if (frame.units.length !== ir.units.length) {
    bad.push('单元数不符 @t=' + t + ': ' + frame.units.length + ' != ' + ir.units.length);
  }
  for (const u of frame.units) {
    for (const k of ['x', 'y', 'a', 's', 'opacity', 'depth']) {
      if (typeof u[k] !== 'number' || !Number.isFinite(u[k])) bad.push(u.id + '.' + k + ' 非有限数 @t=' + t);
    }
    if (u.kind === 'rect') {
      for (const k of ['w', 'h']) {
        if (typeof u[k] !== 'number' || !Number.isFinite(u[k])) bad.push(u.id + '.' + k + ' 非有限数 @t=' + t);
      }
    }
    if (u.kind === 'link') {
      for (const k of ['x1', 'y1', 'x2', 'y2']) {
        if (typeof u[k] !== 'number' || !Number.isFinite(u[k])) bad.push(u.id + '.' + k + ' 非有限数 @t=' + t);
      }
    }
  }
  report.push({ t: t, units: frame.units.length, bytes: a.length });
}
console.log(JSON.stringify({ ok: bad.length === 0, bad: bad, report: report }));
"""


class EdgeValidTests(unittest.TestCase):
    """合法边界样例：校验 / 求帧 / 构建 / 产物门禁四条独立契约。"""

    def test_edge_dir_has_enough_cases(self):
        files = edge_files()
        self.assertGreaterEqual(len(files), 6, f"边界样例不足 6 份: {files}")
        self.assertLessEqual(len(files), 12, f"边界样例过多（每个都要单独跑门禁）: {files}")

    def test_check_ir_passes(self):
        """每份合法边界 IR 都必须通过 check-ir.py（退出码 0）。"""
        for f in edge_files():
            with self.subTest(sample=f.name):
                r = run(["python", str(CHECK_IR), str(f)])
                self.assertEqual(r.returncode, 0, f"{f.name} 未通过校验:\n{r.stdout}{r.stderr}")
                self.assertIn("IR 校验通过", r.stdout)

    def test_render_is_stable_and_finite(self):
        """t ∈ {0, dur/2, dur}：不抛异常、两次 canonical 一致、无数值退化。"""
        for f in edge_files():
            with self.subTest(sample=f.name):
                r = run(["node", "-e", RENDER_SCRIPT, str(CORE), str(f)])
                self.assertEqual(r.returncode, 0, f"{f.name} 求帧抛异常:\n{r.stderr}")
                data = json.loads(r.stdout.strip().splitlines()[-1])
                self.assertTrue(data["ok"], f"{f.name} 求帧异常: {data['bad']}")
                self.assertEqual(len(data["report"]), 3)

    def test_build_to_temp_dir(self):
        """build.js 必须能构建到临时目录（不写 examples/out/）。"""
        out_before = sorted(p.name for p in (ROOT / "examples" / "out").glob("*"))
        for f in edge_files():
            with self.subTest(sample=f.name):
                with tempfile.TemporaryDirectory() as d:
                    r = run(["node", str(BUILD), str(f), d])
                    self.assertEqual(r.returncode, 0, f"{f.name} 构建失败:\n{r.stdout}{r.stderr}")
                    html = Path(d) / (f.stem + ".html")
                    svg = Path(d) / (f.stem + ".svg")
                    self.assertTrue(html.is_file(), f"{f.name} 未产出 HTML")
                    self.assertTrue(svg.is_file(), f"{f.name} 未产出静态 SVG")
                    self.assertGreater(html.stat().st_size, 0)
        out_after = sorted(p.name for p in (ROOT / "examples" / "out").glob("*"))
        self.assertEqual(out_before, out_after, "测试不得写入 examples/out/")

    def test_artifact_gate_toy(self):
        """toy 档预算不放宽：任一样例超预算即报错（如实报告，不调阈值）。"""
        oversize = []
        for f in edge_files():
            with self.subTest(sample=f.name):
                with tempfile.TemporaryDirectory() as d:
                    r = run(["node", str(BUILD), str(f), d])
                    self.assertEqual(r.returncode, 0, f"{f.name} 构建失败:\n{r.stdout}{r.stderr}")
                    html = Path(d) / (f.stem + ".html")
                    g = run(["python", str(CHECK_ARTIFACT), str(html), "--tier", "toy"])
                    if g.returncode != 0:
                        oversize.append(f"{f.name}: {g.stdout.strip()}")
                    self.assertEqual(g.returncode, 0,
                                     f"{f.name} 超出 toy 档预算（未放宽，请如实记录）:\n{g.stdout}{g.stderr}")
        self.assertEqual(oversize, [])


class EdgeInvalidTests(unittest.TestCase):
    """非法边界样例：每份只违反一条规则，且必须被拒绝且输出非空错误。"""

    def test_invalid_dir_has_cases(self):
        files = invalid_files()
        self.assertGreaterEqual(len(files), 3, f"非法边界样例不足 3 份: {files}")

    def test_check_ir_rejects(self):
        for f in invalid_files():
            with self.subTest(sample=f.name):
                r = run(["python", str(CHECK_IR), str(f)])
                self.assertNotEqual(r.returncode, 0, f"{f.name} 未被拒绝（应为非法）")
                message = (r.stdout + r.stderr).strip()
                self.assertTrue(message, f"{f.name} 被拒绝但没有任何错误输出（不可归因）")
                self.assertIn("IR 校验失败", r.stdout, f"{f.name} 的错误输出缺少失败标题")

    def test_build_refuses_invalid(self):
        """失败即不写入：非法 IR 的 build 必须非零退出且不产出文件。"""
        for f in invalid_files():
            with self.subTest(sample=f.name):
                with tempfile.TemporaryDirectory() as d:
                    r = run(["node", str(BUILD), str(f), d])
                    self.assertNotEqual(r.returncode, 0, f"{f.name} 竟被成功构建")
                    self.assertEqual(list(Path(d).iterdir()), [],
                                     f"{f.name} 构建失败却写入了产物（违反失败即不写入）")


if __name__ == "__main__":
    unittest.main()
