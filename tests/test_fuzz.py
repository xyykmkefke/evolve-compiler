#!/usr/bin/env python3
"""随机化测试（fuzz）：把「门禁有效」从手写抽样升级为可复现的统计验证。

合法侧：每份随机 IR 必须过 check-ir.py；内核 renderFrame 不抛异常、canonical 确定、
        paint.drawList 元素数与 FrameDesc 中 visible && opacity>0 的数量一致（两后端契约）。
非法侧：每份单点破坏 IR 必须被 check-ir.py 非零拒绝且错误非空；同时
        node scripts/build.js 非零退出且目标目录无产物（失败即不写入）。

运行：
  python -m unittest tests.test_fuzz -v
  python -m unittest discover -s tests           # 两种跑法都能识别本模块

固定 SEED 保证可复现；失败时打印复现命令与出错 IR 路径。
依赖：Python 标准库 + Node（复用唯一真相源与既有门禁）。
"""
import json
import random
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
# 兼容两种跑法：tests.test_fuzz（包）与 discover -s tests（顶层模块）
for _p in (str(HERE), str(ROOT)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import fuzzgen  # noqa: E402

CORE = ROOT / "src" / "core" / "render.js"
PAINT = ROOT / "src" / "exporters" / "paint.js"
BUILD = ROOT / "scripts" / "build.js"
CHECKIR = ROOT / "scripts" / "check-ir.py"

SEED = 20261225
N_VALID = 120
N_INVALID = 120

_NODE_RENDER_SCRIPT = r"""
const fs = require('fs');
const core = require(__CORE__);
const paint = require(__PAINT__);
const manifest = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const results = [];
for (let ci = 0; ci < manifest.length; ci++) {
  const c = manifest[ci];
  try {
    const ir = JSON.parse(fs.readFileSync(c.path, 'utf8'));
    const ts = [0, ir.dur / 2, ir.dur];
    let ok = true, err = '';
    for (const t of ts) {
      const f1 = core.renderFrame(ir, t);
      const f2 = core.renderFrame(ir, t);
      if (core.canonical(f1) !== core.canonical(f2)) {
        ok = false; err = 'canonical 非确定 @t=' + t; break;
      }
      const dl = paint.drawList(f1);
      const expect = f1.units.filter(u => u.visible && u.opacity > 0).length;
      if (dl.length !== expect) {
        ok = false; err = 'drawList=' + dl.length + ' != 可见且不透明=' + expect + ' @t=' + t; break;
      }
    }
    results.push({ i: c.i, ok: ok, err: err, path: c.path });
  } catch (e) {
    results.push({ i: c.i, ok: false, err: String((e && e.stack) || e), path: c.path });
  }
}
process.stdout.write(JSON.stringify(results));
"""


def _write_node_script(tmp: Path) -> Path:
    text = (_NODE_RENDER_SCRIPT
            .replace("__CORE__", json.dumps(str(CORE)))
            .replace("__PAINT__", json.dumps(str(PAINT))))
    p = tmp / "render_check.js"
    p.write_text(text, encoding="utf-8")
    return p


class FuzzTests(unittest.TestCase):
    # ---- 复现信息 -----------------------------------------------------------
    def _repro_valid(self, idx, path, detail):
        return (
            f"\n[合法侧失败] case #{idx}\n"
            f"复现: python tests/fuzzgen.py --seed {SEED} --count 1 --outdir <dir>\n"
            f"     （或直接检查出错 IR）\n"
            f"出错 IR: {path}\n详情: {detail}\n"
        )

    def _repro_invalid(self, idx, path, cat, detail):
        return (
            f"\n[非法侧失败] case #{idx} ({cat})\n"
            f"复现: python tests/fuzzgen.py --seed {SEED} --count 1 --outdir <dir>\n"
            f"出错 IR: {path}\n详情: {detail}\n"
        )

    # ---- 合法侧 -------------------------------------------------------------
    def test_valid_cases(self):
        """120 份随机合法 IR：过 check-ir；内核确定且两后端契约一致。"""
        rng = random.Random(SEED)
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            cases = []
            manifest = []
            for i in range(N_VALID):
                ir = fuzzgen.gen_valid(rng, {})
                p = d / f"valid_{i}.json"
                p.write_text(json.dumps(ir, ensure_ascii=False), encoding="utf-8")
                cases.append((i, p))
                manifest.append({"i": i, "path": str(p)})

            # 1) check-ir.py 逐份必须通过
            for i, p in cases:
                r = subprocess.run([sys.executable, str(CHECKIR), str(p)],
                                   capture_output=True, text=True, encoding="utf-8", errors="replace")
                self.assertEqual(
                    r.returncode, 0,
                    self._repro_valid(i, p, r.stdout + r.stderr))
                self.assertTrue((r.stdout + r.stderr).strip(),
                                self._repro_valid(i, p, "校验器输出为空"))

            # 2) 单个 node 进程批量验证：确定性 + 两后端元素数契约
            script = _write_node_script(d)
            manifest_path = d / "manifest.json"
            manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
            r = subprocess.run(["node", str(script), str(manifest_path)],
                               cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")
            self.assertEqual(r.returncode, 0, f"node 执行失败:\n{r.stderr}")
            lines = [ln for ln in r.stdout.splitlines() if ln.strip()]
            self.assertTrue(lines, "node 无可解析输出")
            results = json.loads(lines[-1])
            self.assertEqual(len(results), N_VALID, "node 返回用例数不符")
            for res in results:
                self.assertTrue(
                    res["ok"],
                    self._repro_valid(res["i"], Path(res["path"]), res["err"]))

    # ---- 非法侧 -------------------------------------------------------------
    def test_invalid_cases(self):
        """120 份单点破坏 IR：被门禁拒绝，且 build 失败即不写入产物。"""
        rng = random.Random(SEED + 1)
        cats = Counter()
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            bads = []
            for i in range(N_INVALID):
                # 保证含 text/rect/link 各一，使 12 类破坏都具备前提
                kinds = ["text", "rect", "link"]
                kinds += [rng.choice(fuzzgen.KINDS) for _ in range(rng.randint(0, 5))]
                ir = fuzzgen.gen_valid(rng, {"kinds": kinds})
                bad, reason = fuzzgen.mutate_invalid(rng, ir)
                cat = reason.split(":", 1)[0]
                cats[cat] += 1
                p = d / f"bad_{i}.json"
                p.write_text(json.dumps(bad, ensure_ascii=False), encoding="utf-8")
                bads.append((i, p, cat))

                # 1) check-ir.py 必须以非零退出拒绝且错误信息非空
                r = subprocess.run([sys.executable, str(CHECKIR), str(p)],
                                   capture_output=True, text=True, encoding="utf-8", errors="replace")
                self.assertNotEqual(
                    r.returncode, 0,
                    self._repro_invalid(i, p, cat, "check-ir 未拒绝该 IR"))
                self.assertTrue(
                    (r.stdout + r.stderr).strip(),
                    self._repro_invalid(i, p, cat, "错误信息为空"))

            # 2) build 必须非零退出，且失败即不写入产物
            for i, p, cat in bads:
                out = d / f"out_{i}"
                r = subprocess.run(["node", str(BUILD), str(p), str(out)],
                                   cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")
                self.assertNotEqual(
                    r.returncode, 0,
                    self._repro_invalid(i, p, cat, "build 未以非零退出"))
                if out.exists():
                    self.assertEqual(
                        list(out.iterdir()), [],
                        self._repro_invalid(i, p, cat, "构建失败却写入了产物"))

            # 覆盖统计（要求 ≥8 类）
            self.assertGreaterEqual(
                len(cats), 8, f"破坏类型覆盖不足（<8 类）: {dict(cats)}")
            print("\n[非法侧破坏类型覆盖] " +
                  ", ".join(f"{k}={v}" for k, v in sorted(cats.items())))


if __name__ == "__main__":
    unittest.main()
