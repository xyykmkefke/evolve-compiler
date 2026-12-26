#!/usr/bin/env python3
"""M0 生死线自动化测试（K1-K5）。依赖 Python 标准库 + Node（调用唯一真相源）。

运行：python -m unittest discover -s tests -v
"""
import gzip
import json
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IR_PATH = ROOT / "examples" / "hello-world.json"
CORE = ROOT / "src" / "core" / "render.js"
PAINT = ROOT / "src" / "exporters" / "paint.js"
HTML = ROOT / "src" / "exporters" / "html.js"
BUILD = ROOT / "scripts" / "build.js"


def node_eval(script: str) -> str:
    r = subprocess.run(["node", "-e", script], cwd=str(ROOT),
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError(f"node 失败: {r.stderr}")
    return r.stdout.strip()


class M0Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.ir = json.loads(IR_PATH.read_text(encoding="utf-8"))

    def test_k1_determinism(self):
        """K1: 同一 (ir,t) 重复求帧，FrameDesc 规范化哈希一致。"""
        out = node_eval(f"""
          const core=require({json.dumps(str(CORE))});
          const ir=require({json.dumps(str(IR_PATH))});
          const a=core.canonical(core.renderFrame(ir,500));
          const b=core.canonical(core.renderFrame(ir,500));
          console.log(a===b ? 'PASS' : 'FAIL');
        """)
        self.assertEqual(out, "PASS")

    def test_k2_backend_independence(self):
        """K2: 两发射器消费同一 FrameDesc；同一 FrameDesc 产出等价绘制指令与 SVG。"""
        out = node_eval(f"""
          const core=require({json.dumps(str(CORE))});
          const paint=require({json.dumps(str(PAINT))});
          const ir=require({json.dumps(str(IR_PATH))});
          const frame=core.renderFrame(ir,500);
          const dl=paint.drawList(frame);
          const svg=paint.paintSVG(frame);
          const okDraw=dl.length===frame.units.filter(u=>u.visible&&u.opacity>0).length;
          const okSvg=(svg.match(/<text /g)||[]).length===dl.filter(d=>d.kind==='text').length;
          console.log(okDraw && okSvg ? 'PASS' : 'FAIL');
        """)
        self.assertEqual(out, "PASS")

    def test_k3_keyed_semantics(self):
        """K3: 移动单元身份连续、新增淡入、删除淡出、非焦点由 core 压暗。"""
        out = node_eval(f"""
          const core=require({json.dumps(str(CORE))});
          const ir=require({json.dumps(str(IR_PATH))});
          const get=(t,id)=>core.renderFrame(ir,t).units.find(u=>u.id===id);
          const moved=get(0,'u_moved').y===40 && get(500,'u_moved').y===60 && get(1000,'u_moved').y===80;
          const added=get(0,'u_added').a===0 && get(1000,'u_added').a===1;
          const deleted=get(0,'u_deleted').a===1 && get(1000,'u_deleted').a===0;
          const dim=get(500,'u_dim');
          const dimmed=dim.focus===false && Math.abs(dim.opacity-0.35)<1e-6;
          const ids0=core.renderFrame(ir,0).units.map(u=>u.id).sort().join(',');
          const ids1=core.renderFrame(ir,1000).units.map(u=>u.id).sort().join(',');
          console.log(moved&&added&&deleted&&dimmed&&ids0===ids1 ? 'PASS':'FAIL');
        """)
        self.assertEqual(out, "PASS")

    def test_k4_size_budget(self):
        """K4: 玩具样例单文件 HTML raw<30KB、gzip<9KB。"""
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(["node", str(BUILD), str(IR_PATH), d],
                           cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace", check=True)
            raw = (Path(d) / "hello-world.html").read_bytes()
            gz = gzip.compress(raw, compresslevel=9)
            self.assertLess(len(raw), 30 * 1024, "raw 超过 30KB")
            self.assertLess(len(gz), 9 * 1024, "gzip 超过 9KB")

    def test_k5_zero_dependency_and_isolation(self):
        """K5: 产物无外部请求、含 Shadow DOM closed 隔离与 :host all:initial 兜底。"""
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(["node", str(BUILD), str(IR_PATH), d],
                           cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace", check=True)
            text = (Path(d) / "hello-world.html").read_text(encoding="utf-8")
            self.assertNotIn("<script src", text)
            self.assertNotIn("<link href", text)
            self.assertNotIn("@import", text)
            self.assertIn("attachShadow({mode:'closed'})", text)
            self.assertIn(":host{all:initial;display:block}", text)

    def test_runtime_executes_in_stub_dom(self):
        """K5 补强：内联播放器脚本在最小 DOM stub 下可无错执行并触发绘制。"""
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(["node", str(BUILD), str(IR_PATH), d],
                           cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace", check=True)
            html_text = (Path(d) / "hello-world.html").read_text(encoding="utf-8")
            # 抽取所有 <script> 块内容
            import re
            blocks = re.findall(r"<script>(.*?)</script>", html_text, re.S)
            stub = r"""
              var draws=0;
              var el=function(){return {style:{},setAttribute:function(){},appendChild:function(){},
                insertBefore:function(){},addEventListener:function(){},
                getContext:function(){return {clearRect:function(){},save:function(){},restore:function(){},
                  fillText:function(){draws++},fillRect:function(){draws++}};},
                attachShadow:function(){return {appendChild:function(){}};}};};
              global.document={createElement:el, body:el(), currentScript:{parentNode:el()}};
              global.requestAnimationFrame=function(){};
              var BLOCKS=__BLOCKS__;
              for (var i=0;i<BLOCKS.length;i++) eval(BLOCKS[i]);
              console.log(draws>0 ? 'PASS' : 'FAIL');
            """.replace("__BLOCKS__", json.dumps(blocks))
            out = node_eval(stub)
            self.assertEqual(out, "PASS")

    def test_hidpi_canvas_backing_store_in_stub_dom(self):
        """HiDPI：devicePixelRatio 放大 canvas 后备缓冲并 ctx.scale 同步回逻辑坐标，
        CSS 尺寸保持 IR 的 w/h；dpr=1 时与旧行为一致；dpr 封顶 2×（手机 3× 不爆内存）。"""
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(["node", str(BUILD), str(IR_PATH), d],
                           cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace", check=True)
            html_text = (Path(d) / "hello-world.html").read_text(encoding="utf-8")
            blocks = re.findall(r"<script>(.*?)</script>", html_text, re.S)
            stub = r"""
              const vm=require('vm');
              function run(dpr){
                const scales=[]; let cv=null;
                function el(tag){
                  const e={tagName:tag||'div',style:{},attrs:{},children:[],className:'',textContent:'',
                    setAttribute:function(){}, appendChild:function(c){this.children.push(c);return c;},
                    insertBefore:function(c){this.children.push(c);return c;}, addEventListener:function(){},
                    attachShadow:function(){return el('shadow');}};
                  if(tag==='canvas'){ cv=e;
                    e.getContext=function(){ return {clearRect:function(){},save:function(){},restore:function(){},
                      fillText:function(){},fillRect:function(){},strokeText:function(){},strokeRect:function(){},
                      stroke:function(){},beginPath:function(){},moveTo:function(){},lineTo:function(){},
                      scale:function(x,y){scales.push([x,y]);}}; }; }
                  return e;
                }
                global.document={createElement:el,body:el('body'),currentScript:null};
                global.requestAnimationFrame=function(){};
                global.devicePixelRatio=dpr;
                for(const b of __BLOCKS__){ document.currentScript=el('script'); vm.runInThisContext(b); }
                return {w:cv.width,h:cv.height,cssW:cv.style.width,cssH:cv.style.height,scales:scales};
              }
              console.log(JSON.stringify([run(1),run(2),run(3)]));
            """.replace("__BLOCKS__", json.dumps(blocks))
            a, b, c = json.loads(node_eval(stub))
            w, h = self.ir["w"], self.ir["h"]
            self.assertEqual((a["w"], a["h"], a["cssW"], a["cssH"], a["scales"]), (w, h, f"{w}px", f"{h}px", []))
            self.assertEqual((b["w"], b["h"], b["cssW"], b["cssH"], b["scales"]), (w * 2, h * 2, f"{w}px", f"{h}px", [[2, 2]]))
            self.assertEqual((c["w"], c["scales"]), (w * 2, [[2, 2]]))  # 3× 封顶到 2×

    def test_k2_field_equivalence_backends(self):
        """K2 强化：paintCanvas 与 paintSVG 消费同一 FrameDesc 的 drawList 全字段一致；
        SVG 含深色背景矩形，stroke/strokeWidth 在两后端均体现（不依赖浏览器）。"""
        script = r"""
          const core=require(__CORE__);
          const paint=require(__PAINT__);
          const base=require(__IR__);
          const ir=JSON.parse(JSON.stringify(base));
          ir.styles[0].stroke='#ffcc00'; ir.styles[0].strokeWidth=2;
          const frame=core.renderFrame(ir,500);
          const expected=paint.drawList(frame);
          const FIELDS=['kind','x','y','s','opacity','fill','fontFamily','fontSize',
            'stroke','strokeWidth','text'];
          const fullFields=expected.length>0 && expected.every(function(d){
            return FIELDS.every(function(k){return Object.prototype.hasOwnProperty.call(d,k);});});
          const strokeInList=expected.some(function(d){
            return d.stroke==='#ffcc00' && d.strokeWidth===2;});
          // 用记录型 ctx 捕获 paintCanvas 对 drawList 每个字段的消费
          let cur=null; const canvasRecs=[];
          const ctx={clearRect:function(){},beginPath:function(){},moveTo:function(){},
            lineTo:function(){},save:function(){cur={};},
            restore:function(){canvasRecs.push(cur);cur=null;},
            fillText:function(t,x,y){cur.kind='text';cur.text=t;cur.x=x;cur.y=y;},
            fillRect:function(x,y,w,h){cur.kind='rect';cur.x=x;cur.y=y;cur.rectSize=w;},
            strokeText:function(){cur.stroked=true;},
            strokeRect:function(){cur.stroked=true;},
            stroke:function(){cur.stroked=true;}};
          ['globalAlpha','fillStyle','strokeStyle','lineWidth','font','textBaseline']
            .forEach(function(k){Object.defineProperty(ctx,k,{set:function(v){
              if(cur) cur[k]=v;}});});
          paint.paintCanvas(ctx,frame);
          const svg=paint.paintSVG(frame);
          const canvasOk=canvasRecs.length===expected.length && expected.every(function(d,i){
            const c=canvasRecs[i];
            const base=c.kind===d.kind && c.x===d.x && c.y===d.y &&
              c.globalAlpha===d.opacity && c.fillStyle===d.fill &&
              c.font===((d.fontSize*d.s)+'px '+d.fontFamily) &&
              c.textBaseline==='top';
            const stroke=(!d.stroke||d.strokeWidth<=0) ||
              (c.strokeStyle===d.stroke && c.lineWidth===d.strokeWidth && c.stroked);
            const geom=d.kind==='text' ? c.text===d.text : c.rectSize===8*d.s;
            return base && stroke && geom;});
          const strokeInCanvas=canvasRecs.some(function(c){
            return c.strokeStyle==='#ffcc00' && c.lineWidth===2 && c.stroked;});
          // 解析 SVG 绘制元素（跳过首块底板），逐字段与 drawList 对齐
          const tagRe=/<(text|rect)\b([^>]*?)(?:\/>|>([^<]*)<\/text>)/g;
          const svgRecs=[]; let tm;
          while((tm=tagRe.exec(svg))!==null){
            if(tm[1]==='rect' && /x="0"/.test(tm[2]) && /y="0"/.test(tm[2])) continue;
            svgRecs.push({kind:tm[1],attrs:tm[2],body:tm[3]||''});
          }
          function A(rec,name){
            const m=rec.attrs.match(new RegExp('(?:^|\\s)'+name+'="([^"]*)"'));
            return m?m[1]:null;}
          function unesc(s){return s.replace(/&lt;/g,'<').replace(/&gt;/g,'>')
            .replace(/&quot;/g,'"').replace(/&amp;/g,'&');}
          const svgOk=svgRecs.length===expected.length && expected.every(function(d,i){
            const r=svgRecs[i];
            if(!r || r.kind!==d.kind || Number(A(r,'x'))!==d.x ||
               Number(A(r,'fill-opacity'))!==d.opacity || A(r,'fill')!==d.fill) return false;
            const stroke=(!d.stroke||d.strokeWidth<=0)
              ? A(r,'stroke')===null
              : (A(r,'stroke')===d.stroke && Number(A(r,'stroke-width'))===d.strokeWidth);
            if(d.kind==='text'){
              return stroke && Number(A(r,'y'))===d.y+d.fontSize*d.s &&
                A(r,'font-family')===d.fontFamily &&
                Number(A(r,'font-size'))===d.fontSize*d.s &&
                unesc(r.body)===d.text;
            }
            return stroke && Number(A(r,'width'))===8*d.s && Number(A(r,'height'))===8*d.s;});
          const bg=(svg.match(/<rect\b[^>]*>/)||[])[0]||'';
          const fill=(bg.match(/fill="([^"]+)"/)||[])[1]||'';
          const m=fill.match(/^#([0-9a-f]{6})$/i);
          const dark=!!m && [0,2,4].every(function(i){
            return parseInt(m[1].slice(i,i+2),16)<=64;});
          const bgOk=dark && /x="0"/.test(bg) && /y="0"/.test(bg) &&
            bg.indexOf('width="'+frame.w+'"')>=0 && bg.indexOf('height="'+frame.h+'"')>=0;
          const strokeInSvg=/stroke="#ffcc00"/.test(svg) && /stroke-width="2"/.test(svg);
          console.log(fullFields&&strokeInList&&canvasOk&&strokeInCanvas&&
            svgOk&&bgOk&&strokeInSvg ? 'PASS':'FAIL');
        """.replace("__CORE__", json.dumps(str(CORE))) \
          .replace("__PAINT__", json.dumps(str(PAINT))) \
          .replace("__IR__", json.dumps(str(IR_PATH)))
        self.assertEqual(node_eval(script), "PASS")

    def test_multi_instance_no_crosstalk(self):
        """多实例嵌入：两份不同画布尺寸产物在同一 Node DOM stub 中依次 eval 全部
        <script> 块，触发第一份 Step 按钮后 clearRect 仍为第一份 IR 的宽高。"""
        script = r"""
          const html=require(__HTML__);
          const base=require(__IR__);
          const ir1=Object.assign({},base,{w:640,h:160});
          const ir2=Object.assign({},base,{w:999,h:888,dur:2000});
          function scriptsOf(ir){
            return (html.buildHTML(ir).match(/<script>([\s\S]*?)<\/script>/g)||[])
              .map(function(b){return b.replace(/^<script>/,'').replace(/<\/script>$/,'');});
          }
          const blocks1=scriptsOf(ir1), blocks2=scriptsOf(ir2);
          const vm=require('vm');
          const all=[], clears=[];
          function el(tag){
            const e={tagName:tag||'div',style:{},attrs:{},children:[],className:'',textContent:'',
              setAttribute:function(k,v){this.attrs[k]=v;},
              appendChild:function(c){this.children.push(c);return c;},
              insertBefore:function(c){this.children.push(c);return c;},
              addEventListener:function(){},
              attachShadow:function(){this.shadow=el('shadow');return this.shadow;},
              getContext:function(){
                const self=this, ctx={};
                ['save','restore','fillText','fillRect','strokeText','strokeRect',
                 'stroke','beginPath','moveTo','lineTo'].forEach(function(k){ctx[k]=function(){};});
                ctx.clearRect=function(x,y,w,h){clears.push({el:self,x:x,y:y,w:w,h:h});};
                return ctx;
              }};
            all.push(e);
            return e;
          }
          global.document={createElement:el,body:el('body'),currentScript:null};
          global.requestAnimationFrame=function(){};
          function evalAll(blocks){
            if(blocks.length<1) throw new Error('缺少内联脚本块');
            for(let i=0;i<blocks.length;i++){
              document.currentScript=el('script');
              vm.runInThisContext(blocks[i]);
            }
          }
          evalAll(blocks1);
          evalAll(blocks2);
          const step1=all.filter(function(e){return e.textContent==='Step';})[0];
          const canvas1=all.filter(function(e){return e.tagName==='canvas';})[0];
          if(!step1||!canvas1) throw new Error('缺少 Step 按钮或 canvas');
          step1.onclick();
          const own=clears.filter(function(c){return c.el===canvas1;});
          const last=own[own.length-1];
          console.log(own.length>=2 && last && last.x===0 && last.y===0 &&
            last.w===ir1.w && last.h===ir1.h &&
            clears.some(function(c){return c.w===ir2.w&&c.h===ir2.h;})
            ? 'PASS':'FAIL');
        """.replace("__HTML__", json.dumps(str(HTML))) \
          .replace("__IR__", json.dumps(str(IR_PATH)))
        self.assertEqual(node_eval(script), "PASS")

    def test_host_css_injection_fallback(self):
        """K5 宿主 CSS 注入兜底：静态检查唯一作用域前缀与 :host{all:initial;display:block}；
        stub 注入 --* 变量与全局字体后，以结构不变量（无 var(--)/rem、固定字体栈）
        验证产物不依赖宿主 CSS 变量与根字体（stub 不做真实 CSS 层叠）。"""
        with tempfile.TemporaryDirectory() as d:
            subprocess.run(["node", str(BUILD), str(IR_PATH), d],
                           cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace", check=True)
            text = (Path(d) / "hello-world.html").read_text(encoding="utf-8")
            m = re.search(r"style\.textContent\s*=\s*([\s\S]*?);\s*\n", text)
            css = "".join(re.findall(r"'((?:[^'\\]|\\.)*)'", m.group(1))) if m else ""
            if not css:
                sm = re.search(r"<style[^>]*>(.*?)</style>", text, re.S)
                css = sm.group(1) if sm else ""
            self.assertIn(":host{all:initial;display:block}", css.replace(" ", ""))
            self.assertIn("[data-evolve]", css)
            self.assertRegex(css, r"\.evolve-[A-Za-z0-9_-]+")
            self.assertNotRegex(css, r"(?:^|[,{}])\s*(?:\.[rc]\b|canvas|button|input|span|div)\s*[{,:]")
            self.assertNotIn("var(--", css)
            self.assertNotRegex(css, r"\d+(?:\.\d+)?rem\b")

            blocks = re.findall(r"<script>(.*?)</script>", text, re.S)
            stub = r"""
              const vm=require('vm');
              const styles=[], inline=[];
              function el(tag){
                const e={tagName:tag||'div',style:{},attrs:{},children:[],className:'',textContent:'',
                  setAttribute:function(k,v){this.attrs[k]=v;},
                  appendChild:function(c){
                    this.children.push(c);
                    if(c && c.tagName==='style') styles.push(c.textContent);
                    return c;
                  },
                  insertBefore:function(c){this.children.push(c);return c;},
                  addEventListener:function(){},
                  attachShadow:function(){return el('shadow');},
                  getContext:function(){return {clearRect:function(){},save:function(){},
                    restore:function(){},fillText:function(){},fillRect:function(){},
                    strokeText:function(){},strokeRect:function(){},stroke:function(){}};}};
                inline.push(e.style);
                return e;
              }
              global.document={createElement:el,body:el('body'),currentScript:null,
                documentElement:el('html')};
              // 宿主注入 CSS 变量与全局字体；隔离效果以结构不变量检查
              document.documentElement.style['--evolve-bg']='#ff0000';
              document.documentElement.style.fontFamily='"HostFont",serif';
              global.requestAnimationFrame=function(){};
              for(const b of __BLOCKS__){ document.currentScript=el('script'); vm.runInThisContext(b); }
              const injected=styles.join('');
              const badInline=inline.some(function(s){
                return Object.keys(s).some(function(k){return typeof s[k]==='string' &&
                  (s[k].indexOf('var(--')>=0 || /(^|\s)\d+(?:\.\d+)?rem\b/.test(s[k]));});});
              console.log(injected.indexOf(':host{all:initial;display:block}')>=0 &&
                injected.indexOf('var(--')<0 && !/\d+(?:\.\d+)?rem\b/.test(injected) &&
                injected.indexOf('monospace')>=0 && !badInline ? 'PASS':'FAIL');
            """.replace("__BLOCKS__", json.dumps(blocks))
            self.assertEqual(node_eval(stub), "PASS")


if __name__ == "__main__":
    unittest.main()
