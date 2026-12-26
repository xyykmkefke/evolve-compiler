#!/usr/bin/env python3
"""CLI 的 agent / DX 新命令（`frames` 帧回喂 与 `init` 模板）回归。

- `frames --json` 的输出必须逐字节等于用 `renderFrame(ir, t)` 直接算出的 FrameDesc（同一条真相源）
- `init` 写出的 my-first.json 必须过 `check-ir.py`，且不覆盖已有文件
- 用法错误 / 读文件失败 → 退出码 2；--help 列出两个新命令

运行：python -m unittest discover -s tests -v
"""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLI = ROOT / "bin" / "evolve-compiler.js"
FRAMES = ROOT / "scripts" / "frames.js"
CHECK_IR = ROOT / "scripts" / "check-ir.py"
IR = ROOT / "examples" / "hello-world.json"


def run(args, cwd=None):
    return subprocess.run(["node", str(CLI), *args], cwd=str(cwd or ROOT), capture_output=True,
                          text=True, encoding="utf-8", errors="replace")


class CliAgentTests(unittest.TestCase):
    def test_help_lists_frames_and_init(self):
        r = run(["--help"])
        self.assertEqual(r.returncode, 0)
        self.assertIn("frames <ir.json>", r.stdout)
        self.assertIn("init [dir]", r.stdout)

    def test_frames_json_equals_renderframe(self):
        r = run(["frames", str(IR), "--at", "0,500,1000", "--json"])
        self.assertEqual(r.returncode, 0, r.stderr)
        payload = json.loads(r.stdout)
        self.assertEqual(payload["t"], [0, 500, 1000])
        direct = subprocess.run(
            ["node", "-e",
             "const c=require('./src/core/render.js');const ir=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));"
             "process.stdout.write(JSON.stringify([0,500,1000].map(t=>c.renderFrame(ir,t))))",
             str(IR)],
            cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(json.dumps(payload["frames"], separators=(",", ":")),
                         direct.stdout.strip())

    def test_frames_summary_and_default_sampling(self):
        r = run(["frames", str(IR)])
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("5 units / 8 keys", r.stdout)
        self.assertIn("visible", r.stdout)
        self.assertEqual(r.stdout.count("\nt="), 5)

    def test_frames_usage_errors_exit_2(self):
        self.assertEqual(run(["frames"]).returncode, 2)
        self.assertEqual(run(["frames", "no-such-file.json"]).returncode, 2)
        self.assertEqual(run(["frames", str(IR), "--at", "abc"]).returncode, 2)
        self.assertEqual(subprocess.run(["node", str(FRAMES)]).returncode, 2)

    def test_init_writes_valid_ir_and_refuses_overwrite(self):
        with tempfile.TemporaryDirectory() as d:
            r = run(["init", d])
            self.assertEqual(r.returncode, 0, r.stderr)
            f = Path(d) / "my-first.json"
            self.assertTrue(f.exists())
            # 提示里的路径必须与真实写入路径一致（照抄下一步命令要能跑通）
            self.assertIn(str(f), r.stdout)
            self.assertIn("evolve-compiler check " + str(f), r.stdout)
            chk = subprocess.run(["python", str(CHECK_IR), str(f)], cwd=str(ROOT),
                                 capture_output=True, text=True, encoding="utf-8")
            self.assertEqual(chk.returncode, 0, chk.stderr + chk.stdout)
            again = run(["init", d])
            self.assertEqual(again.returncode, 1)
            self.assertIn("不覆盖", again.stderr)
            fr = run(["frames", str(f), "--at", "600"])
            self.assertEqual(fr.returncode, 0, fr.stderr)

    def test_init_creates_missing_dir(self):
        with tempfile.TemporaryDirectory() as d:
            sub = Path(d) / "nested" / "work"
            r = run(["init", str(sub)])
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertTrue((sub / "my-first.json").exists())


if __name__ == "__main__":
    unittest.main()