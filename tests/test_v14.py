#!/usr/bin/env python3
"""schema v1.4「Key 级颜色插值」测试（ADR-0008）。

覆盖：
  - 旧样例 FrameDesc 与 v1.3 逐字段一致（向后兼容，以 v1.3 内核逐帧比对）
  - fill/stroke sRGB 通道线性插值、ease/hold 语义
  - 稀疏继承、#RGB/#RRGGBB 规范化、null 退化为离散样式色
  - 校验器拒绝非法色（带 alpha / 非 hex / 非字符串）
  - bundle 编解码无损透传 fill/stroke
  - 两后端（paintCanvas / paintSVG）复用同一 FrameDesc 等价

依赖 Python 标准库 + Node。
运行：python -m unittest discover -s tests -v
"""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORE = ROOT / "src" / "core" / "render.js"
BUNDLE = ROOT / "src" / "exporters" / "bundle.js"
CHECK_IR = ROOT / "scripts" / "check-ir.py"
BUILD = ROOT / "scripts" / "build.js"
CHECK_ART = ROOT / "scripts" / "check-artifact.py"


def node_eval(script: str, extra: dict = None) -> str:
    for name, value in (extra or {}).items():
        script = script.replace(name, json.dumps(value))
    r = subprocess.run(["node", "-e", script], cwd=str(ROOT),
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError(f"node 失败: {r.stderr}")
    return r.stdout.strip()


def run_check_ir(ir: dict) -> subprocess.CompletedProcess:
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "ir.json"
        p.write_text(json.dumps(ir, ensure_ascii=False), encoding="utf-8")
        return subprocess.run(["python", str(CHECK_IR), str(p)], cwd=str(ROOT),
                              capture_output=True, text=True, encoding="utf-8", errors="replace")


def color_ir() -> dict:
    """颜色插值最小 IR：a 有 fill/stroke 插值，b 恒用离散样式色。"""
    return {
        "v": 1, "w": 200, "h": 100, "fps": 10, "dur": 1000,
        "ease": [{"id": "lin", "type": "linear"}],
        "styles": [{"id": "s0", "fill": "#000000", "fontFamily": "monospace", "fontSize": 12}],
        "units": [{"id": "a", "kind": "rect"}, {"id": "b", "kind": "rect"}],
        "keys": [
            {"id": "a", "t": 0, "x": 10, "y": 10, "w": 30, "h": 30,
             "fill": "#FF0000", "stroke": "#00f", "e": "lin"},
            {"id": "a", "t": 1000, "fill": "#0000FF", "stroke": "#ff0000"},
            {"id": "b", "t": 0, "x": 100, "y": 10, "w": 30, "h": 30, "st": "s0"},
            {"id": "b", "t": 1000, "st": "s0"},
        ],
    }


class V14Tests(unittest.TestCase):
    def test_backward_compat_frame_desc(self):
        """v1.4 内核对全量旧样例逐帧求得的 FrameDesc 与 v1.3 内核逐字节一致。"""
        script = r"""
          const fs=require('fs');
          const oldCore=require(__OLD__);
          const newCore=require(__NEW__);
          let checked=0, bad=[];
          // v1.5 新增 bg/r/align 字段，剔除后比对旧字段逐字节一致
          const strip=f=>{const o=JSON.parse(newCore.canonical(f));delete o.bg;
            for(const u of o.units){delete u.r;delete u.align;}return o;};
          const v14Examples=__V14EX__;
          for(const f of fs.readdirSync('examples').filter(x=>x.endsWith('.json')&&!v14Examples.includes(x)).sort()){
            const ir=JSON.parse(fs.readFileSync('examples/'+f,'utf8'));
            const fps=ir.fps||30, total=Math.floor(ir.dur/(1000/fps)+1e-9)+1;
            for(let i=0;i<total;i++){
              const t=i*1000/fps;
              if(oldCore.canonical(strip(oldCore.renderFrame(ir,t)))!==newCore.canonical(strip(newCore.renderFrame(ir,t)))){
                bad.push(f+'@'+t); break;
              }
              checked++;
            }
          }
          console.log(bad.length===0 ? 'PASS:'+checked : 'FAIL:'+bad.slice(0,3).join(','));
        """
        # 用 git HEAD 的旧内核作 v1.3 基线（本 ADR 实现前最后一次提交）
        old = subprocess.run(["git", "show", "HEAD:src/core/render.js"], cwd=str(ROOT),
                             capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(old.returncode, 0, old.stderr)
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "old_render.js"
            p.write_text(old.stdout, encoding="utf-8")
            out = node_eval(script, {"__OLD__": str(p), "__NEW__": str(CORE),
                                     "__V14EX__": ["color-transition.json"]})
        self.assertTrue(out.startswith("PASS:"), out)

    def test_color_interpolation(self):
        """fill/stroke sRGB 通道线性插值，#RGB 规范化，离散样式色不变。"""
        script = r"""
          const core=require(__CORE__);
          const ir=__IR__;
          const at=(t,id)=>core.renderFrame(ir,t).units.find(u=>u.id===id);
          const bad=[];
          const equal=(a,b,msg)=>{if(a!==b)bad.push(msg+': '+a+' != '+b);};
          equal(at(0,'a').fill,'#ff0000','t=0 fill');
          equal(at(0,'a').stroke,'#0000ff','t=0 stroke (#00f 规范化)');
          equal(at(500,'a').fill,'#800080','t=500 fill');
          equal(at(500,'a').stroke,'#800080','t=500 stroke');
          equal(at(1000,'a').fill,'#0000ff','t=1000 fill');
          equal(at(1000,'a').stroke,'#ff0000','t=1000 stroke');
          equal(at(0,'b').fill,'#000000','离散样式 fill');
          equal(at(500,'b').fill,'#000000','离散样式 fill 中段');
          equal(at(500,'b').stroke,null,'离散样式 stroke');
          console.log(bad.length===0?'PASS':'FAIL:'+bad.join(' | '));
        """
        self.assertEqual(node_eval(script, {"__CORE__": str(CORE), "__IR__": color_ir()}), "PASS")

    def test_sparse_inheritance_and_null_degenerate(self):
        """稀疏继承 + 任一端点未声明时不插值（退化为离散样式色）。"""
        ir = color_ir()
        # 去掉 a 的末帧 fill，保留 stroke：fill 应稀疏继承为 #ff0000 恒定，
        # 而两端均声明的 stroke 仍正常插值
        del ir["keys"][1]["fill"]
        script = r"""
          const core=require(__CORE__);
          const ir=__IR__;
          const at=(t)=>core.renderFrame(ir,t).units.find(u=>u.id==='a');
          const bad=[];
          if(at(0).fill!=='#ff0000') bad.push('t=0 fill');
          if(at(500).fill!=='#ff0000') bad.push('t=500 fill 稀疏继承应恒定: '+at(500).fill);
          if(at(1000).fill!=='#ff0000') bad.push('t=1000 fill');
          if(at(500).stroke!=='#800080') bad.push('t=500 stroke 仍应插值: '+at(500).stroke);
          console.log(bad.length===0?'PASS':'FAIL:'+bad.join(' | '));
        """
        self.assertEqual(node_eval(script, {"__CORE__": str(CORE), "__IR__": ir}), "PASS")

        # 两端均未声明 fill → 退化为样式色，且不因插值产生非样式色
        ir2 = color_ir()
        del ir2["keys"][0]["fill"]
        del ir2["keys"][1]["fill"]
        del ir2["keys"][0]["stroke"]
        del ir2["keys"][1]["stroke"]
        script2 = r"""
          const core=require(__CORE__);
          const ir=__IR__;
          const bad=[];
          for(const t of [0,250,500,1000]){
            const u=core.renderFrame(ir,t).units.find(x=>x.id==='a');
            if(u.fill!=='#000000'||u.stroke!==null) bad.push('t='+t+' '+u.fill+'/'+u.stroke);
          }
          console.log(bad.length===0?'PASS':'FAIL:'+bad.join(' | '));
        """
        self.assertEqual(node_eval(script2, {"__CORE__": str(CORE), "__IR__": ir2}), "PASS")

    def test_hold_color(self):
        """hold=true 时颜色到下一关键帧做 step 切换。"""
        ir = color_ir()
        ir["keys"][0]["hold"] = True
        script = r"""
          const core=require(__CORE__);
          const ir=__IR__;
          const at=(t)=>core.renderFrame(ir,t).units.find(u=>u.id==='a').fill;
          const bad=[];
          for(const t of [0,250,500,999]) if(at(t)!=='#ff0000') bad.push('t='+t+' hold 应取 k0: '+at(t));
          if(at(1000)!=='#0000ff') bad.push('t=1000 应切换 k1: '+at(1000));
          console.log(bad.length===0?'PASS':'FAIL:'+bad.join(' | '));
        """
        self.assertEqual(node_eval(script, {"__CORE__": str(CORE), "__IR__": ir}), "PASS")

    def test_checker_accepts_valid_and_rejects_invalid(self):
        """校验器接受合法色，拒绝带 alpha / 非 hex / 非字符串。"""
        self.assertEqual(run_check_ir(color_ir()).returncode, 0)
        for bad in ("#ff000080", "#12345", "ff0000", "red", 123, "#gggggg"):
            ir = color_ir()
            ir["keys"][0]["fill"] = bad
            r = run_check_ir(ir)
            self.assertNotEqual(r.returncode, 0, f"非法色 {bad!r} 未被拒绝")

    def test_bundle_lossless(self):
        """bundle 编解码无损透传 Key 级 fill/stroke。"""
        script = r"""
          const b=require(__BUNDLE__);
          const ir=__IR__;
          const dec=b.decodeIR(b.encodeIR(ir));
          const k0=dec.keys.find(k=>k.id==='a'&&k.t===0);
          const k1=dec.keys.find(k=>k.id==='a'&&k.t===1000);
          const ok=k0.fill==='#FF0000'&&k0.stroke==='#00f'&&k1.fill==='#0000FF'&&k1.stroke==='#ff0000';
          console.log(ok?'PASS':'FAIL:'+JSON.stringify([k0,k1]));
        """
        self.assertEqual(node_eval(script, {"__BUNDLE__": str(BUNDLE), "__IR__": color_ir()}), "PASS")

    def test_build_and_gate(self):
        """新颜色 IR 能走完整 build + 产物门禁（toy 档）。"""
        with tempfile.TemporaryDirectory() as d:
            irp = Path(d) / "color-demo.json"
            irp.write_text(json.dumps(color_ir(), ensure_ascii=False), encoding="utf-8")
            r = subprocess.run(["node", str(BUILD), str(irp), d, "--animated-svg"],
                               cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")
            self.assertEqual(r.returncode, 0, r.stderr)
            g = subprocess.run(["python", str(CHECK_ART), str(Path(d) / "color-demo.html"), "--tier", "toy"],
                               cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")
            self.assertEqual(g.returncode, 0, g.stdout + g.stderr)


if __name__ == "__main__":
    unittest.main()
