#!/usr/bin/env python3
"""`scripts/adapter-conformance.mjs`（Adapter 产出 IR 的一致性体检）自身回归。

- 好 IR（examples/hello-world.json）→ 5 项全过、exit 0
- 坏 IR（examples/edge-invalid/dur-zero.json）→ 停在 IR 校验、exit 1
- `--json` 可被机器读（ok / results / artifacts）
- 用法错 → exit 2

运行：python -m unittest discover -s tests -v
"""
import json
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "adapter-conformance.mjs"


def run(args):
    return subprocess.run(["node", str(SCRIPT), *args], cwd=str(ROOT), capture_output=True,
                          text=True, encoding="utf-8", errors="replace")


class AdapterConformanceTests(unittest.TestCase):
    def test_good_ir_passes_all_five(self):
        r = run(["examples/hello-world.json"])
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn("汇总: 通过（5/5）", r.stdout)

    def test_bad_ir_fails_at_validation(self):
        r = run(["examples/edge-invalid/dur-zero.json"])
        self.assertEqual(r.returncode, 1)
        self.assertIn("✗ IR 校验", r.stdout)
        self.assertIn("汇总: 未通过", r.stdout)

    def test_json_output_is_machine_readable(self):
        r = run(["examples/hello-world.json", "--json"])
        d = json.loads(r.stdout)
        self.assertTrue(d["ok"])
        self.assertEqual(d["tier"], "toy")
        self.assertEqual(d["artifacts"]["units"], 5)
        self.assertEqual(d["artifacts"]["keys"], 8)
        self.assertEqual(len(d["results"]), 5)
        self.assertEqual(len(d["sha256"]), 64)

    def test_usage_errors_exit_2(self):
        self.assertEqual(run([]).returncode, 2)
        self.assertEqual(run(["no-such.json"]).returncode, 2)
        self.assertEqual(run(["examples/hello-world.json", "--tier", "bogus"]).returncode, 2)


if __name__ == "__main__":
    unittest.main()