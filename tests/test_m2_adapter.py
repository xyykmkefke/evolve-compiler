#!/usr/bin/env python3
"""M2 领域无关 Adapter SDK 自动化测试。依赖 Python 标准库 + Node（调用唯一真相源）。

运行：python -m unittest discover -s tests -v
"""
import json
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KIT = ROOT / "src" / "adapter" / "kit.js"
CORE = ROOT / "src" / "core" / "render.js"
BUILD = ROOT / "scripts" / "build.js"
CHECK_IR = ROOT / "scripts" / "check-ir.py"
CHECK_ARTIFACT = ROOT / "scripts" / "check-artifact.py"
HANDOVER_IR = ROOT / "examples" / "m2-handover.json"

BUDGET = {"toy": (30 * 1024, 9 * 1024)}

HELPERS = r"""
  const kit = require(__KIT__);
  const core = require(__CORE__);
  const getU = function (f, id) {
    return f.units.filter(function (u) { return u.id === id; })[0];
  };
  function near(a, b, eps) { return Math.abs(a - b) <= (eps || 1e-3); }
""".replace("__KIT__", json.dumps(str(KIT))) \
  .replace("__CORE__", json.dumps(str(CORE)))


def node_eval(script: str) -> str:
    r = subprocess.run(["node", "-e", script], cwd=str(ROOT),
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError(f"node 失败: {r.stderr}")
    return r.stdout.strip()


def node_result(body: str):
    """执行带 return 的 Node 片段并返回 JSON 化结果。"""
    return json.loads(node_eval(
        "console.log(JSON.stringify((function(){" + HELPERS + body + "})()));"))


def run_check(cmd: list[str]) -> str:
    r = subprocess.run(cmd, cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise AssertionError(f"命令失败 ({r.returncode}): {' '.join(cmd)}\n{r.stdout}\n{r.stderr}")
    return r.stdout.strip()


def parse_sizes(out: str):
    m = re.search(r"raw=(\d+)B gzip=(\d+)B", out)
    assert m, f"无法从门禁输出解析体积: {out}"
    return int(m.group(1)), int(m.group(2))


class M2AdapterTests(unittest.TestCase):
    # ---- A1：稳定身份分配 ----
    def test_stable_keys_retains_and_deterministic(self):
        """既有 key 保留；新增项分配不冲突的确定性新 key；重复调用与输入不变。"""
        res = node_result(r"""
          const before = [{ id: 'a' }, { id: 'b' }];
          const after = [{ id: 'b' }, { id: 'c' }, { id: 'a' }, { id: 'd' }];
          const snapB = JSON.stringify(before), snapA = JSON.stringify(after);
          const keyOf = function (item) { return item.id; };
          const r1 = kit.stableKeys(before, after, keyOf);
          const r2 = kit.stableKeys(before, after, keyOf);
          const reserved = kit.stableKeys([{ id: 'k1' }], [{ id: 'k2' }, { id: 'z' }], keyOf);
          const dup = kit.stableKeys([{ id: 'a' }], [{ id: 'a' }, { id: 'a' }], keyOf);
          return {
            r1: r1, identical: JSON.stringify(r1) === JSON.stringify(r2),
            pure: JSON.stringify(before) === snapB && JSON.stringify(after) === snapA,
            reserved: reserved.keys, dup: dup.keys
          };
        """)
        self.assertEqual(res["r1"]["keys"], ["b", "k1", "a", "k2"])
        self.assertEqual(res["r1"]["beforeKeys"], ["a", "b"])
        self.assertEqual(res["r1"]["retained"], ["b", "a"])
        self.assertEqual(res["r1"]["fresh"], ["k1", "k2"])
        self.assertTrue(res["identical"] and res["pure"])
        self.assertEqual(res["reserved"], ["k3", "k4"], "新 key 不得与前后任一组提示 key 冲突")
        self.assertEqual(res["dup"], ["a", "k1"], "同一既有 key 只能被首项继承")

    def test_stable_keys_rejects_invalid_keyOf(self):
        """keyOf 缺失或非法、数组参数非法时给出清晰错误。"""
        res = node_result(r"""
          const cases = [
            [[], [], undefined], [[], [], 'id'],
            [[{ id: 'a' }], [], function () { return 42; }],
            [[], [{ id: 'a' }], function () { return ''; }],
            [null, [], function (x) { return x.id; }],
            [[], {}, function (x) { return x.id; }]
          ];
          return cases.map(function (c) {
            try { kit.stableKeys(c[0], c[1], c[2]); return 'NO_ERROR'; }
            catch (e) { return (e instanceof TypeError) && /stableKeys/.test(e.message); }
          });
        """)
        self.assertEqual(res, [True] * 6, f"非法输入应抛出 TypeError: {res}")

    # ---- A2：等宽网格固定度量 ----
    def test_grid_layout_equal_width_absolute_px(self):
        """等宽网格返回纯函数，绝对 px 坐标 = 原点 + 索引 × 固定度量。"""
        res = node_result(r"""
          const spec = { x: 10, y: 20, colWidth: 80, rowHeight: 30 };
          const at = kit.gridLayout(spec);
          spec.x = 999; spec.colWidth = 1;           // 构造后冻结标量
          const pts = [[0, 0], [1, 2], [3, 0], [2, 4]].map(function (p) {
            return at(p[0], p[1]);
          });
          let formulaOk = true;
          for (let r = 0; r < 5; r++) {
            for (let c = 0; c < 6; c++) {
              const p = at(r, c);
              if (p.x !== 10 + c * 80 || p.y !== 20 + r * 30) formulaOk = false;
            }
          }
          const bad = [];
          [[0, 0, 80, 0], [0, 0, -1, 10], [NaN, 0, 10, 10]].forEach(function (s) {
            try { kit.gridLayout({ x: s[0], y: s[1], colWidth: s[2], rowHeight: s[3] }); bad.push(false); }
            catch (e) { bad.push(true); }
          });
          let idxErr = false;
          try { at(-1, 0); } catch (e) { idxErr = true; }
          return { pts: pts, formulaOk: formulaOk, bad: bad, idxErr: idxErr };
        """)
        self.assertEqual(res["pts"], [
            {"x": 10, "y": 20}, {"x": 170, "y": 50},
            {"x": 10, "y": 110}, {"x": 330, "y": 80},
        ])
        self.assertTrue(res["formulaOk"] and res["idxErr"])
        self.assertEqual(res["bad"], [True] * 3)

    def test_step_plan_timeline(self):
        """stepPlan：把「每步 transition + hold」累加成绝对时间表（enter / settle / end），
        首步 transition 缺省 0，其余缺省取顶层 transition；纯函数、可重复；非法输入带前缀抛错。"""
        res = node_result(r"""
          const a = kit.stepPlan({ steps: [{ hold: 1200 }, { transition: 400, hold: 900 }, { transition: 400, hold: 1200 }] });
          const b = kit.stepPlan({ steps: [{}, {}] });
          const c = kit.stepPlan({ steps: [{ hold: 100 }], start: 250 });
          const d = kit.stepPlan({ steps: [{ transition: 0, hold: 0 }, { transition: 100, hold: 0 }] });
          const again = kit.stepPlan({ steps: [{ hold: 1200 }, { transition: 400, hold: 900 }, { transition: 400, hold: 1200 }] });
          const errs = [];
          [[], {}, { steps: [] }, { steps: [null] }, { steps: [{ hold: -1 }] },
           { steps: [{ transition: -1 }] }, { steps: [{}], hold: NaN }, { steps: [{}], start: -5 }]
            .forEach(function (o) {
              try { kit.stepPlan(o); errs.push('NOERR'); }
              catch (e) { errs.push((e && e.message ? e.message : '').indexOf('stepPlan') === 0 ? 'OK' : 'NOPREFIX'); }
            });
          return { a: a, b: b, c: c, d: d, det: JSON.stringify(a) === JSON.stringify(again), errs: errs };
        """)
        self.assertEqual(res["a"], {"dur": 4100, "steps": [
            {"index": 0, "enter": 0, "settle": 0, "end": 1200},
            {"index": 1, "enter": 1200, "settle": 1600, "end": 2500},
            {"index": 2, "enter": 2500, "settle": 2900, "end": 4100},
        ]})
        self.assertEqual(res["b"], {"dur": 2400, "steps": [
            {"index": 0, "enter": 0, "settle": 0, "end": 1000},
            {"index": 1, "enter": 1000, "settle": 1400, "end": 2400},
        ]})
        self.assertEqual(res["c"], {"dur": 350, "steps": [
            {"index": 0, "enter": 250, "settle": 250, "end": 350}]})
        self.assertEqual(res["d"], {"dur": 100, "steps": [
            {"index": 0, "enter": 0, "settle": 0, "end": 0},
            {"index": 1, "enter": 0, "settle": 100, "end": 100}]})
        self.assertEqual(res["det"], True)
        self.assertEqual(res["errs"], ["OK"] * 8)

    # ---- A3：身份交接 Key 契约与 schema v1.2 ----
    def test_handover_key_contract_and_schema(self):
        """handover 产出纯 Key[]，父淡出/子淡入位移字段完整，且通过 check-ir.py。"""
        keys = node_result(r"""
          return kit.handover({
            parentId: 'p', childIds: ['c1', 'c2'], t: 100, dur: 400,
            parentPos: { x: 30, y: 40 },
            childPos: [{ x: 30, y: 20 }, { x: 30, y: 60 }],
            ease: 'lin', style: 'item', focus: true, z: 2, hold: false
          });
        """)
        self.assertEqual(len(keys), 6)
        self.assertEqual(keys[0]["id"], "p")
        self.assertEqual(keys[0]["t"], 100)
        self.assertEqual(keys[0]["a"], 1)
        self.assertEqual(keys[1]["t"], 500)
        self.assertEqual(keys[1]["a"], 0)
        self.assertEqual(keys[2]["x"], 30)
        self.assertEqual(keys[2]["y"], 40)
        self.assertEqual(keys[2]["a"], 0)
        self.assertEqual(keys[3], dict(keys[3], x=30, y=20, a=1))
        self.assertEqual(keys[4]["x"], 30)
        self.assertEqual(keys[4]["y"], 40)
        self.assertEqual(keys[4]["a"], 0)
        self.assertEqual(keys[5], dict(keys[5], x=30, y=60, a=1))
        for k in keys:
            self.assertEqual(k["st"], "item")
            self.assertIs(k["focus"], True)
            self.assertEqual(k["z"], 2)
        for k in (keys[0], keys[2], keys[4]):
            self.assertEqual(k["e"], "lin")
            self.assertIs(k["hold"], False)
        for k in (keys[1], keys[3], keys[5]):
            self.assertNotIn("e", k)
            self.assertNotIn("hold", k)

        ir = {
            "v": 1, "w": 640, "h": 240, "fps": 30, "dur": 600,
            "ease": [{"id": "lin", "type": "linear"}],
            "styles": [{"id": "item", "fill": "#e6e6e6", "fontFamily": "monospace", "fontSize": 16}],
            "units": [{"id": "p", "kind": "text"}, {"id": "c1", "kind": "text"}, {"id": "c2", "kind": "text"}],
            "keys": keys,
        }
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "handover.json"
            p.write_text(json.dumps(ir, ensure_ascii=False), encoding="utf-8")
            out = run_check(["python", str(CHECK_IR), str(p)])
            self.assertIn("IR 校验通过", out)

    # ---- A4：交接区间求帧连续性 ----
    def test_handover_render_frame_continuity(self):
        """交接区间父淡出子淡入，子位置从 parentPos 连续位移到 childPos，canonical 确定。"""
        res = node_result(r"""
          const keys = kit.handover({
            parentId: 'p', childIds: ['c1', 'c2'], t: 100, dur: 400,
            parentPos: { x: 30, y: 40 },
            childPos: [{ x: 30, y: 20 }, { x: 30, y: 60 }],
            ease: 'lin', style: 'item', focus: true, z: 2
          });
          const ir = {
            v: 1, w: 640, h: 240, fps: 30, dur: 600,
            ease: [{ id: 'lin', type: 'linear' }],
            styles: [{ id: 'item', fill: '#e6e6e6', fontFamily: 'monospace', fontSize: 16 }],
            units: [{ id: 'p', kind: 'text' }, { id: 'c1', kind: 'text' }, { id: 'c2', kind: 'text' }],
            keys: keys
          };
          const ts = [100, 200, 300, 400, 500];
          const snaps = ts.map(function (t) {
            const f = core.renderFrame(ir, t);
            return {
              t: t, p: getU(f, 'p').a,
              c1: { a: getU(f, 'c1').a, x: getU(f, 'c1').x, y: getU(f, 'c1').y },
              c2: { a: getU(f, 'c2').a, x: getU(f, 'c2').x, y: getU(f, 'c2').y }
            };
          });
          return {
            snaps: snaps,
            stable: core.canonical(core.renderFrame(ir, 300)) ===
                    core.canonical(core.renderFrame(ir, 300))
          };
        """)
        self.assertTrue(res["stable"])
        snaps = res["snaps"]
        self.assertEqual([s["p"] for s in snaps], [1, 0.75, 0.5, 0.25, 0])
        self.assertEqual([s["c1"]["a"] for s in snaps], [0, 0.25, 0.5, 0.75, 1])
        self.assertEqual([s["c2"]["a"] for s in snaps], [0, 0.25, 0.5, 0.75, 1])
        self.assertEqual([s["c1"]["y"] for s in snaps], [40, 35, 30, 25, 20])
        self.assertEqual([s["c2"]["y"] for s in snaps], [40, 45, 50, 55, 60])
        for s in snaps:
            self.assertEqual(s["c1"]["x"], 30)
            self.assertEqual(s["c2"]["x"], 30)
            self.assertAlmostEqual(s["p"] + s["c1"]["a"], 1, places=6,
                                   msg="父子可见性之和保持连续")

    # ---- A5：样例 IR、交接求帧与产物门禁 ----
    def test_example_handover_ir_and_artifact_gate(self):
        """样例符合 schema v1.2、层级与连接线成立，构建到临时目录并通过 toy 门禁。"""
        out = run_check(["python", str(CHECK_IR), str(HANDOVER_IR)])
        self.assertIn("IR 校验通过", out)
        res = node_result(r"""
          const ir = require(__IR__);
          function snap(t) {
            const f = core.renderFrame(ir, t);
            return {
              p: getU(f, 'u_parent'), a: getU(f, 'u_child_a'),
              b: getU(f, 'u_child_b'), l: getU(f, 'l_ref'), c: getU(f, 'u_context')
            };
          }
          return { s0: snap(200), sMid: snap(450), s1: snap(700) };
        """.replace("__IR__", json.dumps(str(HANDOVER_IR))))
        s0, sm, s1 = res["s0"], res["sMid"], res["s1"]
        self.assertEqual(s0["p"]["a"], 1)
        self.assertEqual(s0["a"]["a"], 0)
        self.assertEqual((s0["a"]["x"], s0["a"]["y"]), (40, 60))
        self.assertAlmostEqual(sm["p"]["a"], 0.5)
        self.assertAlmostEqual(sm["a"]["a"], 0.5)
        self.assertAlmostEqual(sm["b"]["a"], 0.5)
        self.assertEqual((sm["a"]["x"], sm["a"]["y"]), (40, 50))
        self.assertEqual((sm["b"]["x"], sm["b"]["y"]), (40, 80))
        self.assertEqual(s1["p"]["a"], 0)
        self.assertEqual(s1["a"]["a"], 1)
        self.assertEqual((s1["a"]["x"], s1["a"]["y"]), (40, 40))
        self.assertEqual((s1["b"]["x"], s1["b"]["y"]), (40, 100))
        self.assertEqual(s1["a"]["parent"], "u_origin")
        self.assertEqual(s1["a"]["depth"], 1)
        self.assertTrue(s1["l"]["arrow"])
        self.assertEqual(s1["l"]["a"], 1)
        self.assertAlmostEqual(s1["l"]["y1"], 48, places=3,
                               msg="连接线端点应随子单元移动")
        self.assertFalse(s1["c"]["focus"])
        self.assertAlmostEqual(s1["c"]["opacity"], 0.35)
        with tempfile.TemporaryDirectory() as d:
            run_check(["node", str(BUILD), str(HANDOVER_IR), d])
            html_path = Path(d) / "m2-handover.html"
            svg_path = Path(d) / "m2-handover.svg"
            self.assertTrue(html_path.is_file() and svg_path.is_file())
            gate = run_check(["python", str(CHECK_ARTIFACT), str(html_path), "--tier", "toy"])
            raw, gz = parse_sizes(gate)
            self.assertLess(raw, BUDGET["toy"][0])
            self.assertLess(gz, BUDGET["toy"][1])

    # ---- A6：UMD 与零领域依赖边界 ----
    def test_kit_umd_and_purity_boundaries(self):
        """UMD 暴露全局与 CommonJS 导出；无时间/随机/外部依赖/环境读取。"""
        out = node_eval(r"""
          const kit = require(__KIT__);
          const ok = globalThis.EvolveKit === kit &&
            ['stableKeys', 'gridLayout', 'handover', 'stepPlan', 'stagger'].every(function (k) {
              return typeof kit[k] === 'function';
            }) && kit.tokens && typeof kit.tokens === 'object' && Object.keys(kit).length === 6;
          console.log(ok ? 'PASS' : 'FAIL');
        """.replace("__KIT__", json.dumps(str(KIT))))
        self.assertEqual(out, "PASS")
        src = KIT.read_text(encoding="utf-8")
        src = re.sub(r"/\*[\s\S]*?\*/|(?:^|\s)//[^\n]*", "", src)
        for forbidden in ("Date.now", "Math.random", "require(", "import ",
                          "document", "window", "fetch("):
            self.assertNotIn(forbidden, src, f"kit 不得依赖 {forbidden}")

    def test_design_tokens_and_stagger(self):
        """kit.tokens 是可直接放进 IR 的确定性常量；stagger 生成错峰时刻并拒绝非法输入。"""
        out = node_eval(r"""
          const kit = require(__KIT__);
          const t = kit.tokens, bad = [];
          const hex = /^#[0-9a-f]{6}$/;
          for (const k of Object.keys(t.palette)) {
            if (!hex.test(t.palette[k])) bad.push('palette.' + k);
          }
          if (t.focus.dimFactor !== 0.35) bad.push('dimFactor');
          if (t.fontFamily !== 'monospace') bad.push('fontFamily');
          for (const k of Object.keys(t.easing)) {
            const e = t.easing[k];
            if (!e.id || !['linear', 'cubic-bezier', 'step'].includes(e.type)) bad.push('easing.' + k);
            if (e.type === 'cubic-bezier' && (!Array.isArray(e.args) || e.args.length !== 4)) bad.push('easing.args.' + k);
          }
          const st = kit.stagger(4, { interval: 80, start: 100 });
          if (JSON.stringify(st) !== JSON.stringify([100, 180, 260, 340])) bad.push('stagger');
          if (JSON.stringify(kit.stagger(0)) !== JSON.stringify([])) bad.push('stagger0');
          for (const badArgs of [[-1], [1.5], ['2']]) {
            let threw = false;
            try { kit.stagger(badArgs[0]); } catch (e) { threw = true; }
            if (!threw) bad.push('stagger 未拒绝 ' + JSON.stringify(badArgs));
          }
          console.log(bad.length === 0 ? 'PASS' : 'FAIL:' + bad.join(' | '));
        """.replace("__KIT__", json.dumps(str(KIT))))
        self.assertEqual(out, "PASS", out)


if __name__ == "__main__":
    unittest.main()
