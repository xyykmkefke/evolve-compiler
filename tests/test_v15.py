#!/usr/bin/env python3
"""schema v1.5「圆角 / 对齐 / 浅色画布」测试（ADR-0009）。

覆盖：
  - 旧样例 FrameDesc 与 v1.4.5 内核逐帧一致（剔除 v1.5 新增 bg/r/align 字段）
  - rect 圆角 r 插值、钳制到 min(w,h)/2、稀疏继承、hold
  - text 对齐 align 离散切换、SVG text-anchor 与 canvas textAlign 等价、link 锚点随对齐换算
  - 顶层 bg 缺省/规范化、paintSVG/anim.svg/canvas 底板一致
  - 校验器拒绝非法 bg/r/align 及错用单元类型
  - bundle 无损透传 r/align/bg
  - 完整 build + 产物门禁（toy 档）

依赖 Python 标准库 + Node。运行：python -m unittest discover -s tests -v
"""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORE = ROOT / "src" / "core" / "render.js"
PAINT = ROOT / "src" / "exporters" / "paint.js"
SVG = ROOT / "src" / "exporters" / "svg.js"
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


def v15_ir() -> dict:
    """r / align / bg 综合 IR：圆角插值、对齐离散切换、浅色背景。"""
    return {
        "v": 1, "w": 320, "h": 180, "fps": 10, "dur": 1000,
        "bg": "#F6F8FA",
        "ease": [{"id": "lin", "type": "linear"}],
        "styles": [{"id": "s", "fill": "#24292f", "fontFamily": "monospace", "fontSize": 12}],
        "units": [
            {"id": "a", "kind": "rect"},
            {"id": "t", "kind": "text"},
            {"id": "l", "kind": "link", "from": "t", "to": "a", "fromAnchor": "left"},
        ],
        "keys": [
            {"id": "a", "t": 0, "x": 10, "y": 10, "w": 60, "h": 30, "r": 0, "fill": "#58a6ff", "e": "lin"},
            {"id": "a", "t": 1000, "r": 16, "fill": "#3fb950"},
            {"id": "t", "t": 0, "x": 100, "y": 20, "text": "HELLO", "align": "left", "st": "s"},
            {"id": "t", "t": 1000, "align": "right", "st": "s"},
            {"id": "l", "t": 0},
        ],
    }


class V15Tests(unittest.TestCase):
    def test_backward_compat_v145(self):
        """v1.5 内核对 v1.4.5 旧样例逐帧求得的 FrameDesc（剔除新字段）与 v1.4.5 内核逐字节一致。"""
        script = r"""
          const fs=require('fs');
          const oldCore=require(__OLD__);
          const newCore=require(__NEW__);
          const strip=f=>{const o=JSON.parse(JSON.stringify(f));delete o.bg;
            for(const u of o.units){delete u.r;delete u.align;}return o;};
          let checked=0, bad=[];
          for(const f of fs.readdirSync('examples').filter(x=>x.endsWith('.json')).sort()){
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
        old = subprocess.run(["git", "show", "v1.4.5:src/core/render.js"], cwd=str(ROOT),
                             capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(old.returncode, 0, old.stderr)
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "old_render.js"
            p.write_text(old.stdout, encoding="utf-8")
            out = node_eval(script, {"__OLD__": str(p), "__NEW__": str(CORE)})
        self.assertTrue(out.startswith("PASS:"), out)

    def test_round_corner_interpolation_and_clamp(self):
        """r 线性插值、钳制到 min(w,h)/2，缺省为 0，非 rect 恒为 null。"""
        script = r"""
          const core=require(__CORE__);
          const ir=__IR__;
          const at=(t,id)=>core.renderFrame(ir,t).units.find(u=>u.id===id);
          const bad=[];
          const eq=(a,b,m)=>{if(a!==b)bad.push(m+': '+a+' != '+b);};
          eq(at(0,'a').r,0,'t=0 r');
          eq(at(500,'a').r,8,'t=500 r');
          eq(at(1000,'a').r,15,'t=1000 r 钳制到 h/2=15');
          eq(at(0,'t').r,null,'text 无 r');
          eq(at(0,'l').r,null,'link 无 r');
          // 宽高缩小时 r 同步钳制
          const ir2=JSON.parse(JSON.stringify(ir));
          ir2.keys[0].h=6; ir2.keys[1].h=6;
          eq(core.renderFrame(ir2,1000).units.find(u=>u.id==='a').r,3,'h=6 时 r 钳制到 3');
          console.log(bad.length===0?'PASS':'FAIL:'+bad.join(' | '));
        """
        self.assertEqual(node_eval(script, {"__CORE__": str(CORE), "__IR__": v15_ir()}), "PASS")

    def test_align_and_link_anchor(self):
        """align 离散切换、hold 生效、SVG text-anchor 与 canvas textAlign 等价、link 锚点换算。"""
        script = r"""
          const core=require(__CORE__), paint=require(__PAINT__), svg=require(__SVG__);
          const ir=__IR__;
          const at=(t,id)=>core.renderFrame(ir,t).units.find(u=>u.id===id);
          const bad=[];
          const eq=(a,b,m)=>{if(a!==b)bad.push(m+': '+a+' != '+b);};
          eq(at(0,'t').align,'left','t=0 align');
          eq(at(999,'t').align,'left','离散保持 k0');
          eq(at(1000,'t').align,'right','t=1000 align');
          eq(at(0,'a').align,null,'rect 无 align');
          // SVG text-anchor：仅非 left 输出属性
          const s0=paint.paintSVG(core.renderFrame(ir,0));
          const s1=paint.paintSVG(core.renderFrame(ir,1000));
          eq(/text-anchor="middle"/.test(s0),false,'left 不输出 text-anchor');
          eq(/text-anchor="end"/.test(s1),true,'right 输出 text-anchor=end');
          // canvas textAlign
          let alignSeen=null;
          const ctx={clearRect(){},save(){},restore(){},
            fillText(){},fillRect(){},beginPath(){},moveTo(){},lineTo(){},stroke(){},
            set textAlign(v){alignSeen=v;}};
          Object.defineProperty(ctx,'fillStyle',{set(){}});
          Object.defineProperty(ctx,'globalAlpha',{set(){}});
          paint.paintCanvas(ctx,core.renderFrame(ir,1000));
          eq(alignSeen,'right','canvas textAlign');
          // link 锚点：text 右对齐时包围盒左边界 = x - 文本估算宽度
          const f=core.renderFrame(ir,1000), link=f.units.find(u=>u.id==='l');
          const expectX=100-5*12*0.6;
          eq(link.x1,expectX,'右对齐文本左锚点 x1');
          // SMIL 动画 SVG 使用自定义底板
          const anim=svg.paintAnimatedSVG(ir);
          eq(anim.includes('fill="#f6f8fa"'),true,'anim.svg 底板颜色');
          console.log(bad.length===0?'PASS':'FAIL:'+bad.join(' | '));
        """
        self.assertEqual(node_eval(script, {"__CORE__": str(CORE), "__PAINT__": str(PAINT),
                                            "__SVG__": str(SVG), "__IR__": v15_ir()}), "PASS")

    def test_background_and_checker(self):
        """bg 缺省/规范化、校验器拒绝非法 bg/r/align。"""
        ir = v15_ir()
        self.assertEqual(run_check_ir(ir).returncode, 0)
        base = v15_ir()
        del base["bg"]
        script = r"""
          const core=require(__CORE__), paint=require(__PAINT__);
          const ir=__IR__, base=__BASE__;
          const bad=[];
          if(core.renderFrame(ir,0).bg!=='#f6f8fa') bad.push('bg 规范化');
          if(core.renderFrame(base,0).bg!=='#0d1117') bad.push('bg 缺省');
          if(!paint.paintSVG(core.renderFrame(ir,0)).startsWith(
            '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180">'+
            '<rect x="0" y="0" width="320" height="180" fill="#f6f8fa"/>')) bad.push('SVG 底板');
          // canvas 自定义背景铺满
          let bgFill=null;
          const ctx={clearRect(){},save(){},restore(){},fillRect(x,y,w,h){bgFill=[x,y,w,h];},
            beginPath(){},moveTo(){},lineTo(){},stroke(){},fillText(){},strokeText(){},strokeRect(){},fill(){}};
          Object.defineProperty(ctx,'fillStyle',{set(v){if(v==='#f6f8fa')bgFill=bgFill||'color';}});
          paint.paintCanvas(ctx,core.renderFrame(ir,0));
          if(!bgFill) bad.push('canvas 未铺自定义背景');
          console.log(bad.length===0?'PASS':'FAIL:'+bad.join(' | '));
        """
        self.assertEqual(node_eval(script, {"__CORE__": str(CORE), "__PAINT__": str(PAINT),
                                            "__IR__": ir, "__BASE__": base}), "PASS")
        for bad_bg in ("#ffffff80", "white", 123, "#gggggg"):
            x = v15_ir(); x["bg"] = bad_bg
            self.assertNotEqual(run_check_ir(x).returncode, 0, f"非法 bg {bad_bg!r} 未被拒绝")
        for bad_r in (-1, True, "4", "#fff"):
            x = v15_ir(); x["keys"][0]["r"] = bad_r
            self.assertNotEqual(run_check_ir(x).returncode, 0, f"非法 r {bad_r!r} 未被拒绝")
        for bad_align in ("middle", 0, None):
            x = v15_ir(); x["keys"][2]["align"] = bad_align
            self.assertNotEqual(run_check_ir(x).returncode, 0, f"非法 align {bad_align!r} 未被拒绝")
        # 错用单元类型
        x = v15_ir(); x["keys"][2]["r"] = 4  # text 不应有 r
        self.assertNotEqual(run_check_ir(x).returncode, 0)
        x = v15_ir(); x["keys"][0]["align"] = "center"  # rect 不应有 align
        self.assertNotEqual(run_check_ir(x).returncode, 0)

    def test_bundle_lossless(self):
        """bundle 编解码无损透传 r/align/bg。"""
        script = r"""
          const b=require(__BUNDLE__);
          const ir=__IR__;
          const dec=b.decodeIR(b.encodeIR(ir));
          const k0=dec.keys.find(k=>k.id==='a'&&k.t===0);
          const k1=dec.keys.find(k=>k.id==='a'&&k.t===1000);
          const t1=dec.keys.find(k=>k.id==='t'&&k.t===1000);
          const ok=dec.bg==='#F6F8FA'&&k0.r===0&&k1.r===16&&t1.align==='right';
          console.log(ok?'PASS':'FAIL:'+JSON.stringify([dec.bg,k0,k1,t1]));
        """
        self.assertEqual(node_eval(script, {"__BUNDLE__": str(BUNDLE), "__IR__": v15_ir()}), "PASS")

    def test_build_and_gate(self):
        """v1.5 IR 能走完整 build + 产物门禁（toy 档）且含浅色底板与圆角。"""
        with tempfile.TemporaryDirectory() as d:
            irp = Path(d) / "v15-demo.json"
            irp.write_text(json.dumps(v15_ir(), ensure_ascii=False), encoding="utf-8")
            r = subprocess.run(["node", str(BUILD), str(irp), d, "--animated-svg"],
                               cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")
            self.assertEqual(r.returncode, 0, r.stderr)
            html = (Path(d) / "v15-demo.html").read_text(encoding="utf-8")
            self.assertIn("background:#F6F8FA", html)
            self.assertIn('rx="', (Path(d) / "v15-demo.anim.svg").read_text(encoding="utf-8"))
            g = subprocess.run(["python", str(CHECK_ART), str(Path(d) / "v15-demo.html"), "--tier", "toy"],
                               cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")
            self.assertEqual(g.returncode, 0, g.stdout + g.stderr)


if __name__ == "__main__":
    unittest.main()
