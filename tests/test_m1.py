#!/usr/bin/env python3
"""M1 生死线自动化测试（L1-L5）。依赖 Python 标准库 + Node（调用唯一真相源）。

运行：python -m unittest discover -s tests -v
"""
import gzip
import json
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORE = ROOT / "src" / "core" / "render.js"
PAINT = ROOT / "src" / "exporters" / "paint.js"
HTML = ROOT / "src" / "exporters" / "html.js"
BUILD = ROOT / "scripts" / "build.js"
CHECK_IR = ROOT / "scripts" / "check-ir.py"
CHECK_ARTIFACT = ROOT / "scripts" / "check-artifact.py"
M1_IR = ROOT / "examples" / "m1-hierarchy.json"
M0_MIN = ROOT / "examples" / "m0-minimal.json"
M0_STRESS = ROOT / "examples" / "m0-stress.json"

BUDGET = {"toy": (30 * 1024, 9 * 1024), "stress": (120 * 1024, 30 * 1024)}

HELPERS = r"""
  const core = require(__CORE__);
  const paint = require(__PAINT__);
  function mkIR(units, keys, extra) {
    return Object.assign({
      v: 1, w: 640, h: 240, fps: 30, dur: 1000,
      ease: [{ id: 'lin', type: 'linear' }],
      styles: [
        { id: 's', fill: '#ffffff', fontFamily: 'monospace', fontSize: 16 },
        { id: 'e', fill: '#ffcc00', stroke: '#ffcc00', strokeWidth: 2 }
      ],
      units: units, keys: keys
    }, extra || {});
  }
  function getU(frame, id) {
    return frame.units.filter(function (u) { return u.id === id; })[0];
  }
  function near(a, b) { return Math.abs(a - b) < 1e-3; }
""".replace("__CORE__", json.dumps(str(CORE))) \
  .replace("__PAINT__", json.dumps(str(PAINT)))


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


class M1Tests(unittest.TestCase):
    # ---- L1：层级坐标与缩放递归合成确定性 ----
    def test_l1_hierarchy_recursive_composition(self):
        """L1: 三代嵌套 absX=parentAbsX+localX*parentAbsS、有效缩放与 depth/parent 递归合成。"""
        res = node_result(r"""
          var ir = mkIR(
            [{id:'z_root',kind:'rect'}, {id:'m_mid',kind:'rect',parent:'z_root'},
             {id:'a_leaf',kind:'text',parent:'m_mid'}, {id:'x_top',kind:'rect'}],
            [
              {id:'z_root',t:0,x:10,y:20,s:2,e:'lin'},
              {id:'z_root',t:1000,x:30,y:20,s:1},
              {id:'m_mid',t:0,x:5,y:10,s:1.5},
              {id:'a_leaf',t:0,x:3,y:4,s:0.5,text:'HI'},
              {id:'x_top',t:0,x:100,y:100,z:1}
            ]);
          function snap(t) {
            var f = core.renderFrame(ir, t);
            return {
              order: f.units.map(function (u) { return u.id; }),
              root: getU(f,'z_root'), mid: getU(f,'m_mid'), leaf: getU(f,'a_leaf')
            };
          }
          return {f0:snap(0), f500:snap(500), f1000:snap(1000)};
        """)
        for key, exp in [
            ("f0",    ((10, 20, 2), (20, 40, 3), (29, 52, 1.5))),
            ("f500",  ((20, 20, 1.5), (27.5, 35, 2.25), (34.25, 44, 1.125))),
            ("f1000", ((30, 20, 1), (35, 30, 1.5), (39.5, 36, 0.75))),
        ]:
            s = res[key]
            for name, (ex, ey, es) in zip(("root", "mid", "leaf"), exp):
                u = s[name]
                self.assertAlmostEqual(u["x"], ex, places=3, msg=f"{key}.{name}.x")
                self.assertAlmostEqual(u["y"], ey, places=3, msg=f"{key}.{name}.y")
                self.assertAlmostEqual(u["s"], es, places=3, msg=f"{key}.{name}.s")
            self.assertEqual(s["root"]["depth"], 0)
            self.assertIsNone(s["root"]["parent"])
            self.assertEqual(s["mid"]["depth"], 1)
            self.assertEqual(s["mid"]["parent"], "z_root")
            self.assertEqual(s["leaf"]["depth"], 2)
            self.assertEqual(s["leaf"]["parent"], "m_mid")
        # 排序：z 升序 → depth 升序 → id 字典序（x_top 的 z=1 故排在最后）
        self.assertEqual(res["f0"]["order"], ["z_root", "m_mid", "a_leaf", "x_top"])

    def test_l1_deterministic_canonical_hash(self):
        """L1: 同一 (ir,t) 重复求值 canonical 哈希一致（含样例与三代嵌套）。"""
        res = node_result(r"""
          const crypto = require('crypto');
          const sample = require(__M1__);
          function hashes(ir, ts) {
            function h(t) {
              return crypto.createHash('sha256')
                .update(core.canonical(core.renderFrame(ir, t))).digest('hex');
            }
            var a = ts.map(h), b = ts.map(h);
            return { stable: a.join(',') === b.join(','),
                     distinct: a[0] !== a[1], values: a };
          }
          return { sample: hashes(sample, [0, 500, 1000]),
                   repeated: hashes(core.renderFrame(sample, 500), [0, 500]) };
        """.replace("__M1__", json.dumps(str(M1_IR))))
        self.assertTrue(res["sample"]["stable"])
        self.assertTrue(res["sample"]["distinct"])
        self.assertTrue(res["repeated"]["stable"])

    # ---- L2：焦点与可见性沿父链传播 ----
    def test_l2_focus_visibility_and_scale_propagation(self):
        """L2: 父 focus=false 子 opacity=0.35（不二次压暗）；父 a=0 子 visible=false；父缩放影响子绝对坐标。"""
        res = node_result(r"""
          var ir = mkIR(
            [{id:'p',kind:'rect'}, {id:'c',kind:'text',parent:'p'},
             {id:'g',kind:'rect',parent:'c'},
             {id:'q',kind:'rect'}, {id:'qc',kind:'text',parent:'q'}],
            [
              {id:'p',t:0,x:10,y:10,s:2,focus:false,e:'lin'},
              {id:'p',t:1000,s:3},
              {id:'c',t:0,x:5,y:0,s:1,focus:false},
              {id:'g',t:0,x:2,y:2,s:1},
              {id:'q',t:0,x:0,y:0,a:0,s:1,focus:true},
              {id:'qc',t:0,x:1,y:1,a:1,s:1,focus:true}
            ]);
          function snap(t) {
            var f = core.renderFrame(ir, t);
            return {
              units: {
                p: getU(f,'p'), c: getU(f,'c'), g: getU(f,'g'),
                q: getU(f,'q'), qc: getU(f,'qc')
              },
              dl: paint.drawList(f).map(function (d) { return d.kind + ':' + d.x + ':' + d.y; })
            };
          }
          return {f0:snap(0), f1000:snap(1000)};
        """)
        u0 = res["f0"]["units"]
        for uid in ("p", "c", "g"):
            self.assertFalse(u0[uid]["focus"], f"{uid} 应继承非焦点")
            self.assertAlmostEqual(u0[uid]["opacity"], 0.35, places=6, msg=uid)
            self.assertTrue(u0[uid]["visible"], uid)
        self.assertAlmostEqual(u0["p"]["x"], 10)
        self.assertAlmostEqual(u0["c"]["x"], 20, msg="父缩放 2 应放大子局部 x=5 到 20")
        self.assertAlmostEqual(u0["c"]["y"], 10)
        self.assertAlmostEqual(u0["g"]["x"], 24, msg="孙代应递归叠加父链缩放")
        self.assertAlmostEqual(u0["g"]["y"], 14)
        self.assertFalse(u0["q"]["visible"])
        self.assertFalse(u0["qc"]["visible"], "父 a=0 时子应 visible=false")
        self.assertAlmostEqual(u0["qc"]["opacity"], 0)
        self.assertEqual(len(res["f0"]["dl"]), 3, "drawList 应排除 a=0 的父子链")
        u1 = res["f1000"]["units"]
        self.assertAlmostEqual(u1["c"]["x"], 25, msg="父 s=3 时子 absX=10+5*3")
        self.assertAlmostEqual(u1["g"]["x"], 31, msg="父 s=3 时孙 absX=25+2*3")
        self.assertAlmostEqual(u1["c"]["s"], 3)

    # ---- L3：link 端点跟随移动单元与锚点语义 ----
    def test_l3_link_follows_motion_and_anchors(self):
        """L3: center/left/right/top/bottom 锚点包围盒求值、端点跟随父链移动、arrow 与 drawList 字段完整。"""
        res = node_result(r"""
          var ir = mkIR(
            [{id:'r',kind:'rect'}, {id:'t',kind:'text'}, {id:'c',kind:'text',parent:'r'},
             {id:'l1',kind:'link',from:'r',to:'t',fromAnchor:'center',toAnchor:'left',arrow:true},
             {id:'l2',kind:'link',from:'t',to:'r',fromAnchor:'right',toAnchor:'top',arrow:false},
             {id:'l3',kind:'link',from:'c',to:'t',fromAnchor:'center',toAnchor:'bottom',arrow:true}],
            [
              {id:'r',t:0,x:10,y:20,s:1,e:'lin'},
              {id:'r',t:1000,x:50,y:20,s:1},
              {id:'t',t:0,x:100,y:50,s:1,text:'ABCD'},
              {id:'c',t:0,x:2,y:2,s:1,text:'XY'},
              {id:'l1',t:0,a:1,focus:true,z:5,st:'e'},
              {id:'l2',t:0,a:1,focus:true,z:5},
              {id:'l3',t:0,a:1,focus:true,z:5,st:'e'}
            ]);
          function snap(t) {
            var f = core.renderFrame(ir, t);
            var dl = paint.drawList(f);
            var dlById = {}, k = 0;
            f.units.forEach(function (u) {
              if (u.visible && u.opacity > 0) dlById[u.id] = dl[k++];
            });
            var FIELDS = ['kind','depth','parent','x','y','s','opacity','fill','fontFamily',
                          'fontSize','stroke','strokeWidth','text','x1','y1','x2','y2','arrow'];
            var links = {};
            ['l1','l2','l3'].forEach(function (id) {
              var u = getU(f, id), d = dlById[id];
              links[id] = { unit: u, draw: d,
                fields: FIELDS.every(function (k) {
                  return Object.prototype.hasOwnProperty.call(d, k);
                }),
                passthrough: FIELDS.every(function (k) { return d[k] === u[k]; }) };
            });
            return { links: links, dlCount: dl.length };
          }
          return {f0:snap(0), f500:snap(500)};
        """)
        l1 = res["f0"]["links"]["l1"]
        l2 = res["f0"]["links"]["l2"]
        l3 = res["f0"]["links"]["l3"]
        # r 包围盒 (10,20,8,8) center=(14,24)；t 包围盒 (100,50,38.4,16) left=(100,58)
        self.assertAlmostEqual(l1["unit"]["x1"], 14, places=3)
        self.assertAlmostEqual(l1["unit"]["y1"], 24, places=3)
        self.assertAlmostEqual(l1["unit"]["x2"], 100, places=3)
        self.assertAlmostEqual(l1["unit"]["y2"], 58, places=3)
        # t right=(138.4,58) → r top=(14,20)
        self.assertAlmostEqual(l2["unit"]["x1"], 138.4, places=3)
        self.assertAlmostEqual(l2["unit"]["y1"], 58, places=3)
        self.assertAlmostEqual(l2["unit"]["x2"], 14, places=3)
        self.assertAlmostEqual(l2["unit"]["y2"], 20, places=3)
        # c 在 r 内 (12,22)，text='XY' 包围盒 (12,22,19.2,16) center=(21.6,30)；t bottom=(119.2,66)
        self.assertAlmostEqual(l3["unit"]["x1"], 21.6, places=3)
        self.assertAlmostEqual(l3["unit"]["y1"], 30, places=3)
        self.assertAlmostEqual(l3["unit"]["x2"], 119.2, places=3)
        self.assertAlmostEqual(l3["unit"]["y2"], 66, places=3)
        # 端点随移动单元跟随（r.x 10→30→50）
        self.assertAlmostEqual(res["f500"]["links"]["l1"]["unit"]["x1"], 34, places=3)
        self.assertAlmostEqual(res["f500"]["links"]["l2"]["unit"]["x2"], 34, places=3)
        self.assertAlmostEqual(res["f500"]["links"]["l3"]["unit"]["x1"], 41.6, places=3)
        for key, expect_arrow, expect_depth in [("l1", True, 0), ("l2", False, 0), ("l3", True, 1)]:
            rec = res["f0"]["links"][key]
            self.assertTrue(rec["fields"], f"{key} drawList 字段不完整")
            self.assertTrue(rec["passthrough"], f"{key} drawList 未透传 FrameDesc 字段")
            self.assertEqual(rec["unit"]["x"], 0)
            self.assertEqual(rec["unit"]["y"], 0)
            self.assertEqual(rec["unit"]["s"], 1)
            self.assertEqual(rec["unit"]["arrow"], expect_arrow)
            self.assertEqual(rec["unit"]["depth"], expect_depth)
            self.assertIsNone(rec["unit"]["parent"])

    # ---- L4：两后端 drawList 全字段一致与 SVG link 绘制 ----
    def test_l4_two_backends_equivalence_and_svg_link(self):
        """L4: paintCanvas 与 paintSVG 消费同一 drawList 全字段；SVG 含 #0d1117 底板与 link 的 <line>/<polygon>。"""
        res = node_result(r"""
          var ir = mkIR(
            [{id:'r',kind:'rect'}, {id:'t',kind:'text'},
             {id:'l1',kind:'link',from:'r',to:'t',fromAnchor:'right',toAnchor:'left',arrow:true},
             {id:'l2',kind:'link',from:'t',to:'r',fromAnchor:'bottom',toAnchor:'top',arrow:false}],
            [
              {id:'r',t:0,x:10,y:20,s:1.5},
              {id:'t',t:0,x:100,y:50,s:1,text:'ABCD'},
              {id:'l1',t:0,a:1,focus:true,z:5,st:'e'},
              {id:'l2',t:0,a:0.7,focus:false,z:5}
            ]);
          var frame = core.renderFrame(ir, 0);
          var dl = paint.drawList(frame);
          var FIELDS = ['kind','depth','parent','x','y','s','opacity','fill','fontFamily',
                        'fontSize','stroke','strokeWidth','text','x1','y1','x2','y2','arrow'];
          var allFields = dl.length === frame.units.length &&
            dl.every(function (d, i) {
              return FIELDS.every(function (k) {
                return Object.prototype.hasOwnProperty.call(d, k) && d[k] === frame.units[i][k];
              });
            });
          // 记录型 Canvas ctx：覆盖矩形/文本/连线所需方法
          var cur = null, recs = [], ops = [];
          var ctx = {
            clearRect: function () { ops = []; },
            beginPath: function () { cur.ops.push(['beginPath']); },
            moveTo: function (x, y) { cur.ops.push(['moveTo', x, y]); },
            lineTo: function (x, y) { cur.ops.push(['lineTo', x, y]); },
            stroke: function () { cur.ops.push(['stroke']); cur.stroked = true; },
            save: function () { cur = { ops: [] }; },
            restore: function () { recs.push(cur); cur = null; },
            fillText: function (t, x, y) { cur.kind = 'text'; cur.text = t; cur.x = x; cur.y = y; },
            fillRect: function (x, y, w, h) { cur.kind = 'rect'; cur.x = x; cur.y = y; cur.w = w; cur.h = h; },
            strokeText: function () { cur.stroked = true; },
            strokeRect: function () { cur.stroked = true; }
          };
          ['globalAlpha','fillStyle','strokeStyle','lineWidth','font','textBaseline']
            .forEach(function (k) {
              Object.defineProperty(ctx, k, { set: function (v) { if (cur) cur[k] = v; } });
            });
          paint.paintCanvas(ctx, frame);
          var canvasBalanced = (cur === null && recs.length === dl.length);
          var canvasOk = canvasBalanced && dl.every(function (d, i) {
            var c = recs[i];
            if (c.globalAlpha !== d.opacity || c.fillStyle !== d.fill) return false;
            if (d.kind === 'link') {
              var color = d.stroke || d.fill, lw = d.strokeWidth || 1;
              var o = c.ops;
              if (c.strokeStyle !== color || c.lineWidth !== lw || !c.stroked) return false;
              if (o[0][0] !== 'beginPath' || o[1][0] !== 'moveTo' ||
                  o[1][1] !== d.x1 || o[1][2] !== d.y1 ||
                  o[2][0] !== 'lineTo' || o[2][1] !== d.x2 || o[2][2] !== d.y2) return false;
              if (o[o.length - 1][0] !== 'stroke') return false;
              return d.arrow ? o.length === 8 : o.length === 4;
            }
            var stroke = (!d.stroke || d.strokeWidth <= 0) ||
              (c.strokeStyle === d.stroke && c.lineWidth === d.strokeWidth && c.stroked);
            if (d.kind === 'text') {
              return stroke && c.text === d.text && c.x === d.x && c.y === d.y &&
                c.font === (d.fontSize * d.s + 'px ' + d.fontFamily) && c.textBaseline === 'top';
            }
            return stroke && c.x === d.x && c.y === d.y && c.w === 8 * d.s && c.h === 8 * d.s;
          });
          var svg = paint.paintSVG(frame);
          var bg = (svg.match(/<rect\b[^>]*>/) || [])[0] || '';
          var bgOk = /x="0"/.test(bg) && /y="0"/.test(bg) &&
            bg.indexOf('width="' + frame.w + '"') >= 0 &&
            bg.indexOf('height="' + frame.h + '"') >= 0 &&
            /fill="#0d1117"/.test(bg);
          var links = dl.filter(function (d) { return d.kind === 'link'; });
          var arrows = links.filter(function (d) { return d.arrow; });
          function attrs(tag) {
            var re = new RegExp('<' + tag + '\\b([^>]*?)/?>', 'g'), out = [], m;
            while ((m = re.exec(svg)) !== null) out.push(m[1]);
            return out;
          }
          function A(str, name) {
            var m = str.match(new RegExp('(?:^|\\s)' + name + '="([^"]*)"'));
            return m ? m[1] : null;
          }
          var lineAttrs = attrs('line'), polyAttrs = attrs('polygon');
          var svgLinkOk = lineAttrs.length === links.length && polyAttrs.length === arrows.length &&
            links.every(function (d, i) {
              var a = lineAttrs[i], color = d.stroke || d.fill, lw = d.strokeWidth || 1;
              return Number(A(a,'x1')) === d.x1 && Number(A(a,'y1')) === d.y1 &&
                Number(A(a,'x2')) === d.x2 && Number(A(a,'y2')) === d.y2 &&
                A(a,'stroke') === color && Number(A(a,'stroke-width')) === lw &&
                Number(A(a,'stroke-opacity')) === d.opacity;
            }) &&
            arrows.every(function (d, i) {
              var a = polyAttrs[i], color = d.stroke || d.fill;
              var pts = (A(a,'points') || '').split(' ');
              return pts.length === 3 && pts[0] === d.x2 + ',' + d.y2 &&
                A(a,'fill') === color && Number(A(a,'fill-opacity')) === d.opacity;
            });
          // 普通 text/rect 元素与 drawList 仍逐项对应
          var tagRe = /<(text|rect)\b([^>]*?)(?:\/>|>([^<]*)<\/text>)/g;
          var svgRecs = [], tm;
          while ((tm = tagRe.exec(svg)) !== null) {
            if (tm[1] === 'rect' && /x="0"/.test(tm[2]) && /y="0"/.test(tm[2])) continue;
            svgRecs.push({ kind: tm[1], attrs: tm[2], body: tm[3] || '' });
          }
          var plain = dl.filter(function (d) { return d.kind !== 'link'; });
          var plainOk = svgRecs.length === plain.length && plain.every(function (d, i) {
            var r = svgRecs[i];
            if (!r || r.kind !== d.kind || Number(A(r.attrs,'x')) !== d.x ||
                Number(A(r.attrs,'fill-opacity')) !== d.opacity || A(r.attrs,'fill') !== d.fill) return false;
            var stroke = (!d.stroke || d.strokeWidth <= 0)
              ? A(r.attrs,'stroke') === null
              : (A(r.attrs,'stroke') === d.stroke && Number(A(r.attrs,'stroke-width')) === d.strokeWidth);
            return d.kind === 'text'
              ? stroke && Number(A(r.attrs,'y')) === d.y + d.fontSize * d.s &&
                  Number(A(r.attrs,'font-size')) === d.fontSize * d.s && r.body === d.text.replace(/&/g,'&amp;')
              : stroke && Number(A(r.attrs,'width')) === 8 * d.s && Number(A(r.attrs,'height')) === 8 * d.s;
          });
          return { allFields: allFields, canvasOk: canvasOk, bgOk: bgOk,
                   svgLinkOk: svgLinkOk, plainOk: plainOk,
                   linkCount: links.length, arrowCount: arrows.length };
        """)
        self.assertTrue(res["allFields"], "drawList 应完整透传 FrameDesc 全字段")
        self.assertTrue(res["canvasOk"], "paintCanvas 应与 drawList 逐字段一致")
        self.assertTrue(res["bgOk"], "paintSVG 应保留 #0d1117 全幅背景矩形")
        self.assertTrue(res["svgLinkOk"], "paintSVG 的 <line>/<polygon> 应与 drawList 一致")
        self.assertTrue(res["plainOk"], "text/rect 绘制逻辑不得回归")
        self.assertEqual(res["linkCount"], 2)
        self.assertEqual(res["arrowCount"], 1)

    def test_l4_stub_dom_link_runtime(self):
        """L4 补强：M1 产物内联播放器在补齐 link 方法的 DOM stub 下可绘制连线。"""
        with tempfile.TemporaryDirectory() as d:
            run_check(["node", str(BUILD), str(M1_IR), d])
            html_text = (Path(d) / "m1-hierarchy.html").read_text(encoding="utf-8")
            blocks = re.findall(r"<script>(.*?)</script>", html_text, re.S)
            stub = r"""
              var strokes=0, lineTos=0, draws=0;
              var el=function(){return {style:{},setAttribute:function(){},appendChild:function(){},
                insertBefore:function(){},addEventListener:function(){},
                getContext:function(){return {clearRect:function(){},save:function(){},restore:function(){},
                  beginPath:function(){},moveTo:function(){},lineTo:function(){lineTos++;},
                  stroke:function(){strokes++;},fillText:function(){draws++},fillRect:function(){draws++},
                  strokeText:function(){},strokeRect:function(){}};},
                attachShadow:function(){return {appendChild:function(){}};}};};
              global.document={createElement:el, body:el(), currentScript:{parentNode:el()}};
              global.requestAnimationFrame=function(){};
              var BLOCKS=__BLOCKS__;
              for (var i=0;i<BLOCKS.length;i++) eval(BLOCKS[i]);
              console.log(strokes>0 && lineTos>0 && draws>0 ? 'PASS' : 'FAIL');
            """.replace("__BLOCKS__", json.dumps(blocks))
            self.assertEqual(node_eval(stub), "PASS")

    # ---- L5：向后兼容与体积门禁 ----
    def test_l5_backward_compatibility_m0_and_size_gates(self):
        """L5: M0 toy/stress 样例仍可校验/求帧/构建，分档体积门禁不回退。"""
        for ir_path, tier in [(M0_MIN, "toy"), (M0_STRESS, "stress")]:
            with self.subTest(ir=ir_path.name, tier=tier):
                run_check(["python", str(CHECK_IR), str(ir_path)])
                res = node_result(r"""
                  var ir = require(__IR__);
                  var ts = [0, ir.dur / 2, ir.dur];
                  var frames = ts.map(function (t) { return core.renderFrame(ir, t); });
                  var stable = frames.every(function (f) {
                    return core.canonical(f) === core.canonical(core.renderFrame(ir, f.t));
                  });
                  var fields = frames.every(function (f) {
                    return f.units.every(function (u) {
                      return u.kind !== 'link' &&
                        Object.prototype.hasOwnProperty.call(u, 'depth') &&
                        Object.prototype.hasOwnProperty.call(u, 'parent') &&
                        u.depth === 0 && u.parent === null;
                    });
                  });
                  var f = frames[0], dl = paint.drawList(f), svg = paint.paintSVG(f);
                  return { stable: stable, fields: fields,
                           dlOk: dl.length === f.units.filter(function (u) {
                             return u.visible && u.opacity > 0; }).length,
                           svgOk: /fill="#0d1117"/.test(svg) &&
                                  !/<line\b/.test(svg) && !/<polygon\b/.test(svg) };
                """.replace("__IR__", json.dumps(str(ir_path))))
                self.assertTrue(res["stable"] and res["fields"] and res["dlOk"] and res["svgOk"], res)
                with tempfile.TemporaryDirectory() as d:
                    run_check(["node", str(BUILD), str(ir_path), d])
                    out = run_check(["python", str(CHECK_ARTIFACT),
                                     str(Path(d) / (ir_path.stem + ".html")),
                                     "--tier", tier])
                    raw, gz = parse_sizes(out)
                    self.assertLess(raw, BUDGET[tier][0], f"{ir_path.name} raw 超标")
                    self.assertLess(gz, BUDGET[tier][1], f"{ir_path.name} gzip 超标")

    def test_l5_m1_artifact_toy_gate(self):
        """L5: M1 样例产物满足 toy 档 raw<30KB、gzip<9KB。"""
        self.assertTrue(M1_IR.is_file(), "缺少 examples/m1-hierarchy.json")
        self.assertTrue((ROOT / "examples" / "out" / "m1-hierarchy.html").is_file())
        self.assertTrue((ROOT / "examples" / "out" / "m1-hierarchy.svg").is_file())
        run_check(["python", str(CHECK_IR), str(M1_IR)])
        out = run_check(["python", str(CHECK_ARTIFACT),
                         str(ROOT / "examples" / "out" / "m1-hierarchy.html")])
        raw, gz = parse_sizes(out)
        self.assertLess(raw, BUDGET["toy"][0], "M1 raw 超过 30KB")
        self.assertLess(gz, BUDGET["toy"][1], "M1 gzip 超过 9KB")
        svg = (ROOT / "examples" / "out" / "m1-hierarchy.svg").read_text(encoding="utf-8")
        self.assertIn('fill="#0d1117"', svg)
        self.assertIn("<line ", svg)
        self.assertIn("<polygon ", svg)
        # 实际产物按字节读取复核 gzip 数值
        html_bytes = (ROOT / "examples" / "out" / "m1-hierarchy.html").read_bytes()
        self.assertEqual(raw, len(html_bytes))
        self.assertEqual(gz, len(gzip.compress(html_bytes, compresslevel=9)))


if __name__ == "__main__":
    unittest.main()
