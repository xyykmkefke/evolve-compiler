#!/usr/bin/env python3
"""基准脚本的自身回归（可复现性也算契约）：analyze.mjs 的合成 IR 与浏览器绘制基准。

- analyze.mjs 是纯 Node：无条件跑（小合成 IR，只看输出结构，不锁数值）
- bench-paint.mjs 要真实浏览器：找不到浏览器时 skip（不算失败），有则跑 2 帧看结构

运行：python -m unittest discover -s tests -v
"""
import json
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ANALYZE = ROOT / "scripts" / "analyze.mjs"
BENCH_PAINT = ROOT / "scripts" / "bench-paint.mjs"

BROWSERS = [
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
]


def run(cmd, timeout=180):
    return subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8",
                          errors="replace", timeout=timeout)


def node_has_global_websocket():
    """bench-paint.mjs 用 Node 内置 WebSocket 走 CDP，需要 Node >= 22。"""
    r = run(["node", "-e", "process.stdout.write(typeof WebSocket)"])
    return r.stdout.strip() == "function"


class BenchScripts(unittest.TestCase):
    def test_analyze_synthetic_frame_case(self):
        r = run(["node", str(ANALYZE), "--json", "--synthetic", "40:4"])
        self.assertEqual(r.returncode, 0, r.stderr[-500:])
        report = json.loads(r.stdout)
        synth = [f for f in report["frames"] if str(f.get("file", "")).startswith("synthetic ")]
        self.assertEqual(len(synth), 1, report["frames"])
        row = synth[0]
        self.assertEqual(row["keys"], 40)
        self.assertEqual(row["units"], 4)
        for field in ("p50", "p99", "max", "samples"):
            self.assertIn(field, row)
        self.assertGreaterEqual(row["max"], row["p50"])

    def test_bench_paint_reports_rows(self):
        if not any(Path(b).exists() for b in BROWSERS):
            self.skipTest("本机没有 Edge/Chrome，跳过浏览器基准")
        if not node_has_global_websocket():
            self.skipTest("Node < 22 没有内置 WebSocket，bench-paint 需要 Node >= 22")
        html = ROOT / "examples" / "out" / "hello-world.html"
        if not html.exists():
            self.skipTest("缺少 examples/out/hello-world.html（先跑 build）")
        r = run(["node", str(BENCH_PAINT), "--html", str(html),
                 "--ir", str(ROOT / "examples" / "hello-world.json"), "--frames", "2", "--json"])
        self.assertEqual(r.returncode, 0, r.stderr[-500:])
        rep = json.loads(r.stdout)
        self.assertEqual(len(rep["rows"]), 1)
        row = rep["rows"][0]
        for field in ("keys", "units", "paintP50", "flushP50", "totalP50", "totalP99"):
            self.assertIn(field, row)
        self.assertGreaterEqual(row["totalP50"], 0)


if __name__ == "__main__":
    unittest.main()