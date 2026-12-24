#!/usr/bin/env python3
"""M3 零依赖 SMIL 动画 SVG 导出后端自动化测试。依赖 Python 标准库 + Node。

运行：python -m unittest discover -s tests -v
"""
import gzip
import json
import math
import re
import subprocess
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORE = ROOT / "src" / "core" / "render.js"
PAINT = ROOT / "src" / "exporters" / "paint.js"
SVG = ROOT / "src" / "exporters" / "svg.js"
BUILD = ROOT / "scripts" / "build.js"
CHECK_IR = ROOT / "scripts" / "check-ir.py"
EXAMPLES = ROOT / "examples"
SAMPLES = ["m0-minimal", "m1-hierarchy", "m1-link", "m2-handover"]
NS = {"s": "http://www.w3.org/2000/svg"}
LOCAL = "{http://www.w3.org/2000/svg}"
BG = "fill=#0d1117"

HELPERS = r"""
  const core = require(__CORE__);
  const paint = require(__PAINT__);
  const svg = require(__SVG__);
""".replace("__CORE__", json.dumps(str(CORE))) \
  .replace("__PAINT__", json.dumps(str(PAINT))) \
  .replace("__SVG__", json.dumps(str(SVG)))


def node_eval(script: str) -> str:
    r = subprocess.run(["node", "-e", script], cwd=str(ROOT),
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError(f"node 失败: {r.stderr}")
    return r.stdout.strip()


def node_result(body: str):
    return json.loads(node_eval(
        "console.log(JSON.stringify((function(){" + HELPERS + body + "})()));"))


def run_check(cmd: list[str]) -> str:
    r = subprocess.run(cmd, cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise AssertionError(f"命令失败 ({r.returncode}): {' '.join(cmd)}\n{r.stdout}\n{r.stderr}")
    return r.stdout.strip()


def gen_animated(name: str, opts: dict | None, out: Path) -> dict:
    """调用 paintAnimatedSVG(ir, opts) 写文件并返回元数据。"""
    ir_path = str(EXAMPLES / (name + ".json"))
    script = HELPERS + r"""
      const ir = require(__IR__);
      const out = svg.paintAnimatedSVG(ir, __OPTS__);
      require('fs').writeFileSync(__OUT__, out, 'utf8');
      console.log(JSON.stringify({
        bytes: Buffer.byteLength(out, 'utf8'),
        frames: (out.match(/id="evolve_f_\d+"/g) || []).length,
        sampled: /sampled=yes/.test(out)
      }));
    """.replace("__IR__", json.dumps(ir_path)) \
      .replace("__OPTS__", json.dumps(opts or {})) \
      .replace("__OUT__", json.dumps(str(out)))
    return json.loads(node_eval(script))


def expected_frames(name: str, opts: dict | None = None) -> int:
    ir = json.loads((EXAMPLES / (name + ".json")).read_text(encoding="utf-8"))
    fps = (opts or {}).get("fps", ir["fps"])
    total = math.floor(ir["dur"] / (1000 / fps) + 1e-9) + 1
    return min(total, (opts or {}).get("maxFrames", 120))


def draw_counts(name: str, times_ms: list[float]) -> list[int]:
    ir_path = str(EXAMPLES / (name + ".json"))
    body = r"""
      const ir = require(__IR__);
      return __TIMES__.map(function (t) {
        const list = paint.drawList(core.renderFrame(ir, t));
        return list.reduce(function (n, d) {
          return n + (d.kind === 'link' && d.arrow ? 2 : 1);
        }, 0);
      });
    """.replace("__IR__", json.dumps(ir_path)) \
      .replace("__TIMES__", json.dumps(times_ms))
    return node_result(body)


def static_frame0(name: str, out: Path) -> None:
    ir_path = str(EXAMPLES / (name + ".json"))
    script = HELPERS + r"""
      const ir = require(__IR__);
      require('fs').writeFileSync(__OUT__, paint.paintSVG(core.renderFrame(ir, 0)), 'utf8');
    """.replace("__IR__", json.dumps(ir_path)) \
      .replace("__OUT__", json.dumps(str(out)))
    node_eval(script)


def elem_sig(el: ET.Element) -> tuple:
    return (el.tag, tuple(sorted(el.attrib.items())), (el.text or ""))


def bg_attrs(w: int, h: int) -> dict:
    return {"x": "0", "y": "0", "width": str(w), "height": str(h), "fill": "#0d1117"}


def draw_elems(g: ET.Element, w: int, h: int) -> list:
    """帧组内的绘制元素（排除 SMIL <set> 与 #0d1117 全幅底板）。"""
    bg = bg_attrs(w, h)
    return [e for e in g
            if e.tag != LOCAL + "set" and not (e.tag == LOCAL + "rect" and e.attrib == bg)]


def check_no_external(text: str) -> None:
    urls = re.findall(r"https?://[^\s\"'<>]+", text)
    for u in urls:
        assert u == "http://www.w3.org/2000/svg", f"存在外部 URL: {u}"
    assert "<script" not in text.lower(), "不得含脚本"
    assert "@import" not in text.lower(), "不得含 @import"
    assert "href=" not in text.lower(), "不得含外部 href"


class M3AnimatedSVGTests(unittest.TestCase):
    def test_samples_wellformed_bg_frames_set_and_no_external(self):
        """四份样例动画 SVG：XML 合法、含 #0d1117 底板、正确帧数与 SMIL <set>、无外部引用。"""
        with tempfile.TemporaryDirectory() as d:
            for name in SAMPLES:
                with self.subTest(sample=name):
                    run_check(["python", str(CHECK_IR), str(EXAMPLES / (name + ".json"))])
                    p = Path(d) / (name + ".anim.svg")
                    meta = gen_animated(name, None, p)
                    text = p.read_text(encoding="utf-8")
                    root = ET.fromstring(text)
                    self.assertEqual(root.tag, LOCAL + "svg")
                    self.assertIn('xmlns="http://www.w3.org/2000/svg"', text)
                    ir = json.loads((EXAMPLES / (name + ".json")).read_text(encoding="utf-8"))
                    self.assertEqual(root.attrib.get("width"), str(ir["w"]))
                    self.assertEqual(root.attrib.get("height"), str(ir["h"]))
                    check_no_external(text)

                    groups = root.findall("s:g", NS)
                    exp = expected_frames(name)
                    self.assertEqual(len(groups), exp)
                    self.assertEqual(meta["frames"], exp)
                    self.assertFalse(meta["sampled"])

                    # 首帧含全幅背景，其余帧不重复画背景
                    bg = bg_attrs(ir["w"], ir["h"])
                    self.assertEqual(groups[0].find("s:rect", NS).attrib, bg)
                    for g in groups[1:]:
                        self.assertNotIn(bg, [r.attrib for r in g.findall("s:rect", NS)])

                    # 每帧 display 与 SMIL <set> 确定性十进制秒数
                    for i, g in enumerate(groups):
                        self.assertEqual(g.attrib.get("id"), f"evolve_f_{i}")
                        self.assertEqual(g.attrib.get("display"), "inline" if i == 0 else "none")
                        sets = g.findall("s:set", NS)
                        self.assertTrue(sets)
                        for s in sets:
                            self.assertEqual(s.attrib.get("attributeName"), "display")
                            self.assertIn(s.attrib.get("fill"), ("remove", "freeze"))
                            for attr in ("begin", "dur"):
                                if attr in s.attrib:
                                    val = s.attrib[attr]
                                    self.assertTrue(val.endswith(" s"), val)
                                    self.assertRegex(val[:-2], r"^\d+(\.\d{1,6})?$", val)
                        inline = [s for s in sets if s.attrib.get("to") == "inline"]
                        self.assertEqual(len(inline), 1)
                        self.assertIn(inline[0].attrib.get("fill"), ("remove", "freeze"))
                    self.assertEqual(groups[-1].findall("s:set", NS)[-1].attrib.get("fill"),
                                     "freeze", "最后一帧应保持显示")

    def test_first_frame_matches_paint_svg(self):
        """首帧绘制元素与 paintSVG(renderFrame(ir,0)) 逐元素属性完全一致。"""
        with tempfile.TemporaryDirectory() as d:
            for name in SAMPLES:
                with self.subTest(sample=name):
                    anim = Path(d) / (name + ".anim.svg")
                    static = Path(d) / (name + ".svg")
                    gen_animated(name, None, anim)
                    static_frame0(name, static)
                    sroot = ET.fromstring(static.read_text(encoding="utf-8"))
                    aroot = ET.fromstring(anim.read_text(encoding="utf-8"))
                    s_children = [elem_sig(e) for e in sroot]
                    g0 = aroot.find("s:g", NS)
                    a_children = [elem_sig(e) for e in g0
                                  if e.tag != LOCAL + "set"]
                    self.assertEqual(sroot[0].attrib["fill"], "#0d1117")
                    self.assertEqual(a_children, s_children,
                                     f"{name} 首帧与 paintSVG(renderFrame(ir,0)) 不一致")

    def test_per_frame_element_counts_match_drawlist(self):
        """逐帧元素数与 drawList(renderFrame(ir, t_i)) 一致，严格消费 FrameDesc。"""
        with tempfile.TemporaryDirectory() as d:
            for name in SAMPLES:
                with self.subTest(sample=name):
                    p = Path(d) / (name + ".anim.svg")
                    gen_animated(name, None, p)
                    root = ET.fromstring(p.read_text(encoding="utf-8"))
                    groups = root.findall("s:g", NS)
                    times = []
                    for g in groups:
                        sets = g.findall("s:set", NS)
                        inline = [s for s in sets if s.attrib.get("to") == "inline"][0]
                        times.append(float(inline.attrib["begin"][:-2]) * 1000)
                    expected = draw_counts(name, times)
                    ir = json.loads((EXAMPLES / (name + ".json")).read_text(encoding="utf-8"))
                    actual = [len(draw_elems(g, ir["w"], ir["h"])) for g in groups]
                    self.assertEqual(actual, expected, f"{name} 逐帧元素数与 drawList 不一致")
                    self.assertGreater(sum(expected), 0)

    def test_max_frames_sampling(self):
        """maxFrames=5 时均匀抽样到 5 帧并在 SVG 注释中注明抽样。"""
        with tempfile.TemporaryDirectory() as d:
            for name in SAMPLES:
                with self.subTest(sample=name):
                    p = Path(d) / (name + ".anim5.svg")
                    meta = gen_animated(name, {"maxFrames": 5}, p)
                    text = p.read_text(encoding="utf-8")
                    root = ET.fromstring(text)
                    groups = root.findall("s:g", NS)
                    self.assertEqual(len(groups), 5)
                    self.assertEqual(meta["frames"], 5)
                    self.assertTrue(meta["sampled"])
                    self.assertIn("sampled=yes", text)
                    # 首末帧保留，时间严格递增
                    begins = []
                    for g in groups:
                        inline = [s for s in g.findall("s:set", NS)
                                  if s.attrib.get("to") == "inline"][0]
                        begins.append(float(inline.attrib["begin"][:-2]))
                    self.assertEqual(begins[0], 0.0)
                    self.assertEqual(begins[-1],
                                     json.loads((EXAMPLES / (name + ".json")).read_text(
                                         encoding="utf-8"))["dur"] / 1000.0)
                    self.assertEqual(begins, sorted(set(begins)))
                    times = [b * 1000 for b in begins]
                    ir = json.loads((EXAMPLES / (name + ".json")).read_text(encoding="utf-8"))
                    self.assertEqual(
                        [len(draw_elems(g, ir["w"], ir["h"])) for g in groups],
                        draw_counts(name, times))

    def test_build_flag_animated_svg_and_no_flag_unchanged(self):
        """build.js --animated-svg 产出 <name>.anim.svg 且通过体积/格式校验；无标志保持原行为。"""
        name = "m1-link"
        with tempfile.TemporaryDirectory() as d:
            out = run_check(["node", str(BUILD),
                             str(EXAMPLES / (name + ".json")), d, "--animated-svg"])
            self.assertIn(name + ".anim.svg", out)
            m = re.search(r"raw=(\d+)B\s+gzip=(\d+)B\s+frames=(\d+)", out)
            self.assertIsNotNone(m, out)
            raw, gz, frames = map(int, m.groups())
            p = Path(d) / (name + ".anim.svg")
            data = p.read_bytes()
            self.assertEqual(raw, len(data))
            py_gz = len(gzip.compress(data, compresslevel=9))
            self.assertLess(gz, raw)
            self.assertLess(abs(gz - py_gz), max(1024, raw // 10),
                            "Node/Python gzip 体积应接近")
            self.assertEqual(frames, expected_frames(name))
            static = Path(d) / (name + ".svg")
            self.assertTrue((Path(d) / (name + ".html")).is_file())
            self.assertTrue(static.is_file())
            self.assertGreater(raw, static.stat().st_size)
            self.assertLess(raw, 2 * 1024 * 1024)
            text = data.decode("utf-8")
            root = ET.fromstring(text)
            self.assertEqual(len(root.findall("s:g", NS)), frames)
            check_no_external(text)

        with tempfile.TemporaryDirectory() as d:
            run_check(["node", str(BUILD), str(EXAMPLES / (name + ".json")), d])
            self.assertFalse((Path(d) / (name + ".anim.svg")).exists())


if __name__ == "__main__":
    unittest.main()
