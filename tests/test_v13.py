#!/usr/bin/env python3
"""schema v1.3「rect 可指定宽高」测试（K6）。

覆盖：旧样例缺省兼容（与 v1.2 基线逐字段一致）、w/h 生效、插值、稀疏继承、
校验器拒绝非法 w/h、link 端点跟随 rect 真实尺寸。
依赖 Python 标准库 + Node（调用唯一真相源）。

运行：python -m unittest discover -s tests -v
"""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORE = ROOT / "src" / "core" / "render.js"
CHECK_IR = ROOT / "scripts" / "check-ir.py"

# v1.2 基线：用 git HEAD 的 src/core/render.js（即 v1.2 内核）对每个 (样例, t)
# 求帧，删去新增的 w/h 后取 JSON 的 sha256。新内核删去 w/h 后哈希相等 ⇒
# 顶层字段与每项的每个旧字段逐一相同（哈希对逐字段差异敏感）。
BASELINE = {
    "hello-world": ["f01288f3967faff1d777392f5b8e28ed24c7aac5a71d3ff8682bd51f8c704875",
                   "4f8e3d614b720ca8e42f460163ff5117b08ae83bbab7828ad4494402a40b74fa",
                   "4874d332fcf8d7141d9f7d4598a2a67582284aa4939b503533e13d7b22f0292d"],
    "stress": ["afb44384d4a97f27d946e652c06662e0f07845cf25e458cb2a39b654aa7d26aa",
                  "e0017a04ad4c4ce0a8a0ddd90f51e81212802068ecf0319662364e5ffb3e73ff",
                  "e3f90e2561b3ee4a889d6969b0922ba5f85d449100cbe3e6e1352d67ea68f6a3"],
    "hierarchy": ["364fd21925fba52e99d1748f6da601e9bfd8f2677d9905d043359dccfa9404a0",
                     "c4996ee43ca6937316dd96021c16fe2a54eeada6078fba0c92d3a38a195ffc8c",
                     "5208dac0e16e05d203352e942485c4ddf7853d3a10981d93348e0e202e512071"],
    "links": ["35292e95bc7f1b253272032b4710a7e2a37eb2ca8f150cf3b2cc247c41dbc5de",
                "a28ab5df68ca78edf1279c016c2be0aad9672244e7a3878ae3815ba8eb86cb32",
                "6d8cd36a4957edae6a2ba12a2a6ed81f26b5953c49faddd051917e7a2cca8c00"],
    "handover": ["ad1e3787fa14b5666c9b0e2928655c7ce29957b6dd992c23868b36247b1f16c2",
                    "ba44494536309701c6618b901abcd9b57c47bba26efec52a356dd25a1653827d",
                    "b531ffdb4c7a7c29eac6686a381e9d144dac82d40b08b4da01da7e5259af55c1"],
}
TIMES = [0, 500, 1000]
# v1.2 FrameDesc 每项的旧字段全集（去掉 v1.3 新增 w/h 后必须恰好是这些键）
OLD_FIELDS = ["id", "kind", "x", "y", "a", "s", "focus", "z", "st", "text",
              "fill", "fontFamily", "fontSize", "stroke", "strokeWidth",
              "opacity", "visible", "depth", "parent"]
LINK_EXTRA = ["x1", "y1", "x2", "y2", "arrow"]

STYLE = {"id": "s", "fill": "#ffffff", "fontFamily": "monospace", "fontSize": 10}


def node_eval(script: str, extra: dict = None) -> str:
    for name, value in (extra or {}).items():
        script = script.replace(name, json.dumps(value))
    r = subprocess.run(["node", "-e", script], cwd=str(ROOT),
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError(f"node 失败: {r.stderr}")
    return r.stdout.strip()


def run_check_ir(ir: dict) -> subprocess.CompletedProcess:
    """把 IR 写入临时目录并跑校验器（非法样例必须非零退出）。"""
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "ir.json"
        p.write_text(json.dumps(ir, ensure_ascii=False), encoding="utf-8")
        return subprocess.run(["python", str(CHECK_IR), str(p)],
                              cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")


def sized_ir() -> dict:
    """rect 带 w/h、text 带 s 的最小 IR；link 覆盖 5 种锚点。"""
    return {
        "v": 1, "w": 400, "h": 200, "fps": 30, "dur": 1000,
        "ease": [{"id": "lin", "type": "linear"}],
        "styles": [STYLE],
        "units": [
            {"id": "a", "kind": "rect"},
            {"id": "b", "kind": "rect"},
            {"id": "txt", "kind": "text"},
            {"id": "l_c", "kind": "link", "from": "a", "to": "b"},
            {"id": "l_t", "kind": "link", "from": "a", "to": "b", "fromAnchor": "top"},
            {"id": "l_b", "kind": "link", "from": "a", "to": "b", "fromAnchor": "bottom"},
            {"id": "l_l", "kind": "link", "from": "a", "to": "b", "fromAnchor": "left"},
            {"id": "l_r", "kind": "link", "from": "a", "to": "b", "fromAnchor": "right"},
            {"id": "l_tt", "kind": "link", "from": "txt", "to": "b", "fromAnchor": "left"},
        ],
        "keys": [
            {"id": "a", "t": 0, "x": 10, "y": 20, "w": 100, "h": 40, "st": "s"},
            {"id": "b", "t": 0, "x": 300, "y": 300, "w": 20, "h": 20, "st": "s"},
            {"id": "txt", "t": 0, "x": 50, "y": 100, "s": 2, "text": "abcd", "st": "s"},
            {"id": "l_c", "t": 0}, {"id": "l_t", "t": 0}, {"id": "l_b", "t": 0},
            {"id": "l_l", "t": 0}, {"id": "l_r", "t": 0}, {"id": "l_tt", "t": 0},
        ],
    }


class V13Tests(unittest.TestCase):
    def test_default_compat_baseline(self):
        """K6-a: 5 份旧样例在 t=0/500/1000 的 rect w/h == 8*s；删去 w/h 后与 v1.2 基线逐字段一致。"""
        script = r"""
          const core=require(__CORE__);
          const fs=require('fs');
          const crypto=require('crypto');
          const base=__BASE__;
          const old=__OLD__;
          const linkExtra=__LINKEXTRA__;
          const files=Object.keys(base);
          const bad=[];
          for(const f of files){
            const ir=JSON.parse(fs.readFileSync('examples/'+f+'.json','utf8'));
            [0,500,1000].forEach(function(t,idx){
              const frame=core.renderFrame(ir,t);
              delete frame.bg; // v1.5 新增画布背景
              for(const u of frame.units){
                if(!('w' in u)||!('h' in u)) bad.push(f+'@'+t+' 缺 w/h: '+u.id);
                if(u.kind==='rect'){
                  if(u.w!==8*u.s||u.h!==8*u.s) bad.push(f+'@'+t+' rect 缺省非 8*s: '+u.id);
                }else if(u.w!==null||u.h!==null){
                  bad.push(f+'@'+t+' 非 rect 的 w/h 非 null: '+u.id);
                }
                const expect=u.kind==='link'?old.concat(linkExtra):old;
                const keys=Object.keys(u).filter(function(k){
                  return k!=='w'&&k!=='h'&&k!=='r'&&k!=='align';});
                if(keys.join(',')!==expect.join(',') && keys.sort().join(',')!==expect.slice().sort().join(','))
                  bad.push(f+'@'+t+' 旧字段集合漂移: '+u.id+' -> '+keys.join(','));
                delete u.w; delete u.h; delete u.r; delete u.align;
              }
              const h=crypto.createHash('sha256').update(JSON.stringify(frame)).digest('hex');
              if(h!==base[f][idx]) bad.push(f+'@'+t+' 与 v1.2 基线不一致');
            });
          }
          console.log(bad.length===0 ? 'PASS' : 'FAIL:'+bad.slice(0,3).join(' | '));
        """
        out = node_eval(script, {
            "__CORE__": str(CORE), "__BASE__": BASELINE,
            "__OLD__": OLD_FIELDS, "__LINKEXTRA__": LINK_EXTRA,
        })
        self.assertEqual(out, "PASS", out)

    def test_w_h_effective_and_anchor_bbox(self):
        """K6-b: rect 的 FrameDesc w/h 取声明值，text 为 null；锚点包围盒按真实 w/h 计算。"""
        script = r"""
          const core=require(__CORE__);
          const ir=__IR__;
          const fr=core.renderFrame(ir,0);
          const g=function(id){return fr.units.find(function(u){return u.id===id;});};
          const bad=[];
          const a=g('a'), b=g('b'), txt=g('txt');
          if(a.w!==100||a.h!==40) bad.push('rect a 的 w/h: '+a.w+','+a.h);
          if(b.w!==20||b.h!==20) bad.push('rect b 的 w/h: '+b.w+','+b.h);
          if(txt.w!==null||txt.h!==null) bad.push('text 的 w/h 应为 null');
          if(txt.s!==2) bad.push('text s 应为 2');
          // 锚点：a=(10,20,100,40)  b=(300,300,20,20)  text=(50,100) s=2 fontSize=10
          const p=function(id){const l=g(id);return [l.x1,l.y1,l.x2,l.y2].join(',');};
          const want={
            l_c:  [60,40,310,310],   // center
            l_t:  [60,20,310,310],   // top
            l_b:  [60,60,310,310],   // bottom
            l_l:  [10,40,310,310],   // left
            l_r:  [110,40,310,310],  // right
            l_tt: [50,110,310,310],  // text 左中点：y = 100 + 20/2
          };
          for(const id in want){
            if(p(id)!==want[id].join(',')) bad.push(id+' 端点: '+p(id)+' != '+want[id].join(','));
          }
          console.log(bad.length===0?'PASS':'FAIL:'+bad.join(' | '));
        """
        self.assertEqual(node_eval(script, {"__CORE__": str(CORE), "__IR__": sized_ir()}), "PASS")

    def test_sized_ir_passes_checker(self):
        """K6-b 补：合法 w/h 的 IR 通过 check-ir.py。"""
        r = run_check_ir(sized_ir())
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_interpolation(self):
        """K6-c: w 100→200 线性到 150；cubic-bezier 下与同 e 的 x 进度一致；hold 时 step。"""
        ir = {
            "v": 1, "w": 400, "h": 200, "fps": 30, "dur": 1000,
            "ease": [{"id": "lin", "type": "linear"},
                     {"id": "eio", "type": "cubic-bezier", "args": [0.42, 0, 0.58, 1]}],
            "styles": [STYLE],
            "units": [{"id": "r", "kind": "rect"}, {"id": "h", "kind": "rect"}],
            "keys": [
                {"id": "r", "t": 0, "x": 0, "w": 100, "h": 40, "e": "lin", "st": "s"},
                {"id": "r", "t": 1000, "x": 1000, "w": 200, "h": 40},
                {"id": "h", "t": 0, "x": 0, "w": 100, "h": 10, "e": "eio", "st": "s"},
                {"id": "h", "t": 1000, "x": 1000, "w": 200, "h": 10},
            ],
        }
        script = r"""
          const core=require(__CORE__);
          const ir=__IR__;
          const at=function(t,id){return core.renderFrame(ir,t).units.find(function(u){return u.id===id;});};
          const bad=[];
          const r500=at(500,'r');
          if(r500.w!==150) bad.push('线性 w(500)='+r500.w);
          if(at(0,'r').w!==100||at(1000,'r').w!==200) bad.push('端点 w 不正确');
          // 同一缓动下 x 与 w 的归一化进度必须相同
          [250,500,750].forEach(function(t){
            const s=at(t,'r');
            // 线性：w 进度 = x 进度
            if(Math.abs((s.x/1000)-((s.w-100)/100))>1e-4) bad.push('线性进度不一致 @'+t);
            const e=at(t,'h');
            if(Math.abs((e.x/1000)-((e.w-100)/100))>1e-4) bad.push('bezier 进度不一致 @'+t);
          });
          const e250=at(250,'h');
          if(!(e250.w>100&&e250.w<150)) bad.push('bezier w(250) 单调性异常: '+e250.w);
          if(at(250,'h').w===at(250,'r').w) bad.push('bezier 与线性退化为同值');
          // 确定性：重复求帧一致
          if(JSON.stringify(at(250,'h'))!==JSON.stringify(at(250,'h'))) bad.push('非确定性');
          console.log(bad.length===0?'PASS':'FAIL:'+bad.join(' | '));
        """
        out = node_eval(script, {"__CORE__": str(CORE), "__IR__": ir})
        self.assertEqual(out, "PASS", out)

        # hold：到下一关键帧对 w/h 做 step 切换
        hold_ir = json.loads(json.dumps(ir))
        hold_ir["keys"][0]["hold"] = True
        hold_ir["units"] = [{"id": "r", "kind": "rect"}]
        hold_ir["keys"] = [hold_ir["keys"][0], hold_ir["keys"][1]]
        script2 = r"""
          const core=require(__CORE__);
          const ir=__IR__;
          const w=function(t){return core.renderFrame(ir,t).units[0].w;};
          console.log((w(0)===100&&w(999)===100&&w(1000)===200)?'PASS':'FAIL:'+w(0)+','+w(999)+','+w(1000));
        """
        out2 = node_eval(script2, {"__CORE__": str(CORE), "__IR__": hold_ir})
        self.assertEqual(out2, "PASS", out2)

    def test_sparse_inheritance(self):
        """K6-d: 仅首帧给 w/h，后续帧继承；未声明侧退化为 8*s 常量（null 不参与算术）。"""
        ir = {
            "v": 1, "w": 400, "h": 200, "fps": 30, "dur": 1000,
            "ease": [{"id": "lin", "type": "linear"}],
            "styles": [STYLE],
            "units": [{"id": "k", "kind": "rect"}, {"id": "n", "kind": "rect"}],
            "keys": [
                {"id": "k", "t": 0, "w": 120, "h": 60, "st": "s"},
                {"id": "k", "t": 1000, "x": 100},
                {"id": "n", "t": 0, "st": "s"},
                {"id": "n", "t": 500, "w": 50},
                {"id": "n", "t": 1000, "x": 10},
            ],
        }
        script = r"""
          const core=require(__CORE__);
          const ir=__IR__;
          const at=function(t,id){return core.renderFrame(ir,t).units.find(function(u){return u.id===id;});};
          const bad=[];
          [0,500,1000].forEach(function(t){
            const k=at(t,'k');
            if(k.w!==120||k.h!==60) bad.push('继承失败 @'+t+': '+k.w+','+k.h);
          });
          // 首帧未声明 w：null 不参与算术 → 该段输出 8*s 常量，不出现 NaN
          [0,499].forEach(function(t){
            const n=at(t,'n');
            if(n.w!==8*n.s||n.h!==8*n.s) bad.push('null 退化失败 @'+t+': '+n.w+','+n.h);
          });
          // 第二帧声明 w=50 后被后续帧继承
          [500,999].forEach(function(t){
            const n=at(t,'n');
            if(n.w!==50||n.h!==8*n.s) bad.push('继承/退化混合失败 @'+t+': '+n.w+','+n.h);
          });
          if(at(1000,'n').w!==50) bad.push('末帧继承 w='+at(1000,'n').w);
          const all=core.renderFrame(ir,300).units;
          if(all.some(function(u){return [u.w,u.h].some(function(v){return v!==null&&!isFinite(v);});}))
            bad.push('出现 NaN/Infinity');
          console.log(bad.length===0?'PASS':'FAIL:'+bad.join(' | '));
        """
        out = node_eval(script, {"__CORE__": str(CORE), "__IR__": ir})
        self.assertEqual(out, "PASS", out)

    def test_link_endpoints_follow_rect_size(self):
        """K6-f: rect 设 w/h 后 link 端点随真实尺寸变化（同一定义，改 w 即改端点）。"""
        ir = sized_ir()
        script = r"""
          const core=require(__CORE__);
          const base=__IR__;
          const pick=function(ir,t,id){return core.renderFrame(ir,t).units.find(function(u){return u.id===id;});};
          const bad=[];
          const wide=JSON.parse(JSON.stringify(base));
          wide.keys.find(function(k){return k.id==='a';}).w=200;   // 100 -> 200
          // center/to 不变，right 端点 x 从 110 -> 210，top 仍 (x+w/2)=110
          const before={r:pick(base,0,'l_r'),t:pick(base,0,'l_t'),l:pick(base,0,'l_l')};
          const after={r:pick(wide,0,'l_r'),t:pick(wide,0,'l_t'),l:pick(wide,0,'l_l')};
          if(before.r.x1!==110) bad.push('基准 right x1='+before.r.x1);
          if(after.r.x1!==210) bad.push('加宽后 right x1='+after.r.x1);
          if(after.t.x1!==110) bad.push('加宽后 top x1='+after.t.x1);
          if(after.l.x1!==10) bad.push('left x1 不应随宽度变化: '+after.l.x1);
          if(after.r.x2!==310||after.r.y2!==310) bad.push('to 端点漂移');
          // h 变化影响 bottom/top 的 y
          const tall=JSON.parse(JSON.stringify(base));
          tall.keys.find(function(k){return k.id==='a';}).h=100;   // 40 -> 100
          const bt=pick(tall,0,'l_b');
          if(!(bt.y1===120||bt.y1===20+100)) bad.push('加高后 bottom y1='+bt.y1);
          if(pick(tall,0,'l_t').y1!==20) bad.push('加高后 top y1='+pick(tall,0,'l_t').y1);
          console.log(bad.length===0?'PASS':'FAIL:'+bad.join(' | '));
        """
        out = node_eval(script, {"__CORE__": str(CORE), "__IR__": ir})
        self.assertEqual(out, "PASS", out)

    def test_checker_rejects_invalid_w_h(self):
        """K6-e: text 带 w、rect 带 h=-1、rect 带 w=0 必须被校验器拒绝（非零退出）。"""
        base = sized_ir()

        text_w = json.loads(json.dumps(base))
        text_w["keys"][2]["w"] = 10          # txt 是 text 单元
        r = run_check_ir(text_w)
        self.assertNotEqual(r.returncode, 0, "text 带 w 未被拒绝")
        self.assertIn("为 text 单元不应有 w/h", r.stdout)

        neg_h = json.loads(json.dumps(base))
        neg_h["keys"][0]["h"] = -1
        r = run_check_ir(neg_h)
        self.assertNotEqual(r.returncode, 0, "h=-1 未被拒绝")
        self.assertIn("h 非法", r.stdout)

        zero_w = json.loads(json.dumps(base))
        zero_w["keys"][0]["w"] = 0
        r = run_check_ir(zero_w)
        self.assertNotEqual(r.returncode, 0, "w=0 未被拒绝")
        self.assertIn("w 非法", r.stdout)


if __name__ == "__main__":
    unittest.main()
