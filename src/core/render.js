/* evolve-compiler · 确定性帧内核（唯一真相源）
 * renderFrame(ir, t) -> FrameDesc（纯数据，不画像素）
 * 契约见 src/ir/schema.md v1.5 与 ADR-0002 / ADR-0004 / ADR-0008 / ADR-0009。
 * 纯函数：无 Date.now / 随机 / 可变状态 / 绘图 API。
 * 同一份文件用于构建期与嵌入产物，消除双实现分叉。
 */
(function (root, factory) {
  var api = factory();
  root.EvolveCore = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DIM_FACTOR = 0.35;   // 非焦点压暗系数（由 core 依 focus 唯一推导）
  var PRECISION = 4;       // 定点量化，消除跨引擎浮点抖动

  function q(v) {
    var p = Math.pow(10, PRECISION);
    return Math.round(v * p) / p;
  }

  // cubic-bezier(x1,y1,x2,y2) 在 u∈[0,1] 的 y 值求解：Newton-Raphson + 二分兜底
  function bezier(args, u) {
    if (!args || args.length !== 4) return u;
    var x1 = args[0], y1 = args[1], x2 = args[2], y2 = args[3];
    if (x1 === y1 && x2 === y2) return u;
    function cx(t) { return 3 * (1 - t) * (1 - t) * t * x1 + 3 * (1 - t) * t * t * x2 + t * t * t; }
    function cy(t) { return 3 * (1 - t) * (1 - t) * t * y1 + 3 * (1 - t) * t * t * y2 + t * t * t; }
    function dx(t) { return 3 * (1 - t) * (1 - t) * x1 + 6 * (1 - t) * t * (x2 - x1) + 3 * t * t * (1 - x2); }
    var t = u;
    for (var i = 0; i < 8; i++) {
      var err = cx(t) - u;
      if (Math.abs(err) < 1e-6) break;
      var d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
      if (t < 0 || t > 1) break;
    }
    if (t < 0 || t > 1 || Math.abs(cx(t) - u) > 1e-5) {
      var lo = 0, hi = 1;
      t = u;
      for (var j = 0; j < 24; j++) {
        t = (lo + hi) / 2;
        if (cx(t) < u) lo = t; else hi = t;
      }
    }
    return cy(t);
  }

  function easeValue(easeTable, id, u) {
    if (!id) return u;
    var e = easeTable[id];
    if (!e) return u;
    if (e.type === 'step') return 0;
    if (e.type === 'linear') return u;
    if (e.type === 'cubic-bezier') return bezier(e.args, u);
    return u;
  }

  // w/h（v1.3）：可选矩形宽高（px），缺省 null 时退化为 8*s。
  // fill/stroke（v1.4，ADR-0008）：可选 Key 级颜色，sRGB 插值，缺省回退离散样式色。
  // r/align/bg（v1.5，ADR-0009）：rect 圆角、text 对齐、画布背景。
  var DEFAULTS = {
    x: 0, y: 0, a: 1, s: 1, w: null, h: null, r: null,
    fill: null, stroke: null,
    focus: true, z: 0, st: null, text: '', align: 'left'
  };
  var CONTINUOUS = ['x', 'y', 'a', 's', 'w', 'h', 'r'];
  var COLORS = ['fill', 'stroke'];
  var DISCRETE = ['focus', 'z', 'st', 'text', 'align'];

  // #RGB / #RRGGBB -> [r,g,b]；非法返回 null
  function parseHex(s) {
    if (typeof s !== 'string') return null;
    var m = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(s);
    if (!m) return null;
    var h = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function hex(rgb) {
    return '#' + rgb.map(function (v) {
      var n = Math.round(Math.max(0, Math.min(255, v)));
      return (n < 16 ? '0' : '') + n.toString(16);
    }).join('');
  }
  function normColor(s) { var r = parseHex(s); return r ? hex(r) : null; }
  function mixColor(a, b, u) {
    var c0 = parseHex(a), c1 = parseHex(b);
    return (c0 && c1) ? hex(c0.map(function (v, i) { return v + (c1[i] - v) * u; })) : null;
  }

  // 按 (id, t) 分组并排序
  function indexKeys(keys) {
    var byId = Object.create(null);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      (byId[k.id] || (byId[k.id] = [])).push(k);
    }
    for (var id in byId) {
      if (Object.prototype.hasOwnProperty.call(byId, id)) {
        byId[id].sort(function (a, b) { return a.t - b.t; });
      }
    }
    return byId;
  }

  // 稀疏继承：把每个关键帧补全为该 id 的完整状态
  // defaultSt 由 ir.styles[0].id 提供（schema v1.1：首帧 st 缺省取首样式）
  function resolveKeys(sequence, defaultSt) {
    var prev = Object.assign({}, DEFAULTS, { st: defaultSt });
    var out = [];
    for (var i = 0; i < sequence.length; i++) {
      var k = sequence[i];
      var cur = Object.assign({}, prev);
      for (var p in DEFAULTS) {
        if (Object.prototype.hasOwnProperty.call(k, p)) cur[p] = k[p];
      }
      cur.id = k.id;
      cur.t = k.t;
      cur.e = k.e || null;
      cur.hold = k.hold === true;
      out.push(cur);
      prev = cur;
    }
    return out;
  }

  // 求某 id 在时刻 t 的完整状态
  function evalUnit(resolved, t, easeTable) {
    if (resolved.length === 0) return null;
    if (t <= resolved[0].t) return resolved[0];          // hold-before
    var last = resolved[resolved.length - 1];
    if (t >= last.t) return last;                          // hold-after
    var lo = 0, hi = resolved.length - 1;
    while (lo + 1 < hi) {
      var mid = (lo + hi) >> 1;
      if (resolved[mid].t <= t) lo = mid; else hi = mid;
    }
    var k0 = resolved[lo], k1 = resolved[hi];
    var span = k1.t - k0.t;
    var u = span > 0 ? (t - k0.t) / span : 0;
    var eased = (k0.hold) ? 0 : easeValue(easeTable, k0.e, u);
    var state = { t: q(t), id: k0.id, kind: k0.kind };
    for (var i = 0; i < CONTINUOUS.length; i++) {
      var p = CONTINUOUS[i];
      // w/h/r 未声明时 null 不参与算术，交由 renderFrame 退化为常量
      var hole = (p === 'w' || p === 'h' || p === 'r') && (k0[p] == null || k1[p] == null);
      state[p] = hole ? null : q(k0[p] + (k1[p] - k0[p]) * eased);
    }
    for (var j = 0; j < DISCRETE.length; j++) {
      var d = DISCRETE[j];
      state[d] = k0.hold ? k0[d] : (u < 1 ? k0[d] : k1[d]);
    }
    // v1.4：颜色插值（任一端点 null 则不插值）
    for (var ci = 0; ci < COLORS.length; ci++) {
      var cp = COLORS[ci];
      state[cp] = mixColor(k0[cp], k1[cp], eased);
    }
    state.e = k0.e;
    state.hold = k0.hold;
    return state;
  }

  function byIdTable(arr) {
    var tbl = Object.create(null);
    if (!Array.isArray(arr)) return tbl;
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && typeof arr[i].id === 'string') tbl[arr[i].id] = arr[i];
    }
    return tbl;
  }

  // 锚点包围盒（v1.3 + v1.5）：rect 读 FrameDesc 的 (w, h)（缺省退化 8*s）；
  // text 保持 v1.2 契约 (text.length * fontSize * 0.6 * s, fontSize * s)，
  // v1.5 的 align 决定 x 是左/中/右锚点，据此换算包围盒左边界。
  // 以字号/缩放计算，center 取中点，top/bottom/left/right 取对应边中点。
  function anchorPoint(u, anchor) {
    var w, h, x = u.x, y = u.y;
    if (u.kind === 'rect') {
      w = u.w != null ? u.w : 8 * u.s;
      h = u.h != null ? u.h : 8 * u.s;
    } else {
      w = u.text.length * u.fontSize * 0.6 * u.s;
      h = u.fontSize * u.s;
      if (u.align === 'center') x -= w / 2;
      else if (u.align === 'right') x -= w;
    }
    if (anchor === 'top') return { x: q(x + w / 2), y: q(y) };
    if (anchor === 'bottom') return { x: q(x + w / 2), y: q(y + h) };
    if (anchor === 'left') return { x: q(x), y: q(y + h / 2) };
    if (anchor === 'right') return { x: q(x + w), y: q(y + h / 2) };
    return { x: q(x + w / 2), y: q(y + h / 2) }; // center（含缺省兜底）
  }

  function renderFrame(ir, t) {
    var easeTable = byIdTable(ir.ease);
    var styleTable = byIdTable(ir.styles);
    var defaultSt = (Array.isArray(ir.styles) && ir.styles.length > 0 &&
      ir.styles[0] && typeof ir.styles[0].id === 'string') ? ir.styles[0].id : null;
    var units = ir.units || [];
    var unitTable = byIdTable(units);
    var byId = indexKeys(ir.keys || []);
    var resolved = Object.create(null);
    for (var i = 0; i < units.length; i++) {
      resolved[units[i].id] = resolveKeys(byId[units[i].id] || [], defaultSt);
    }
    var items = Object.create(null);
    var states = Object.create(null);
    var out = [];
    for (var j = 0; j < units.length; j++) {
      var u = units[j];
      var st = evalUnit(resolved[u.id], t, easeTable);
      if (!st) continue;
      var style = styleTable[st.st] || {};
      var isLink = u.kind === 'link';
      var item = {
        id: st.id,
        kind: u.kind,
        x: isLink ? 0 : q(st.x),
        y: isLink ? 0 : q(st.y),
        a: q(st.a),
        s: isLink ? 1 : q(st.s),
        focus: st.focus !== false,
        z: st.z,
        st: st.st,
        text: u.kind === 'text' ? st.text : '',
        w: null,
        h: null,
        r: null,
        align: u.kind === 'text' ? st.align : null,
        // v1.4：Key 级插值色优先，缺省时回退离散样式色（旧 IR 恒为 null，逐字节兼容）
        fill: normColor(st.fill) || style.fill || '#ffffff',
        fontFamily: style.fontFamily || 'monospace',
        fontSize: style.fontSize || 16,
        stroke: normColor(st.stroke) || style.stroke || null,
        strokeWidth: style.strokeWidth || 0,
        // 压暗唯一由 core 依 focus 推导，发射器不得自行解释
        opacity: 0,
        visible: false,
        depth: 0,
        parent: typeof u.parent === 'string' ? u.parent : null
      };
      if (isLink) {
        item.x1 = 0;
        item.y1 = 0;
        item.x2 = 0;
        item.y2 = 0;
        item.arrow = u.arrow === true;
      }
      items[st.id] = item;
      states[st.id] = st;
      out.push(item);
    }

    // 递归合成父链：绝对坐标、有效缩放、有效 a、有效 focus、深度
    var composed = Object.create(null);
    function compose(id, seen) {
      if (composed[id]) return composed[id];
      var st = states[id];
      if (!st) return null;
      seen = seen || Object.create(null);
      if (seen[id]) return null; // 防御非法环（由 check-ir.py 拒绝）
      seen[id] = true;
      var parentId = items[id].parent;
      var p = (parentId && parentId !== id && items[parentId])
        ? compose(parentId, seen) : null;
      var ownX = q(st.x), ownY = q(st.y), ownS = q(st.s), ownA = q(st.a);
      var ownFocus = st.focus !== false;
      var res;
      if (p) {
        res = {
          absX: q(p.absX + ownX * p.effS),
          absY: q(p.absY + ownY * p.effS),
          effS: q(p.effS * ownS),
          effA: q(p.effA * ownA),
          effFocus: p.effFocus && ownFocus,
          depth: p.depth + 1
        };
      } else {
        res = {
          absX: ownX,
          absY: ownY,
          effS: ownS,
          effA: ownA,
          effFocus: ownFocus,
          depth: 0
        };
      }
      composed[id] = res;
      return res;
    }

    // 先合成并落定普通单元，供 link 端点按已求值的 FrameDesc 计算包围盒
    for (var c = 0; c < out.length; c++) {
      if (out[c].kind === 'link') continue;
      var cc = compose(out[c].id);
      if (!cc) continue;
      out[c].x = cc.absX;
      out[c].y = cc.absY;
      out[c].s = cc.effS;
      out[c].a = cc.effA;
      out[c].focus = cc.effFocus;
      out[c].depth = cc.depth;
      out[c].opacity = q(cc.effA * (cc.effFocus ? 1 : DIM_FACTOR));
      out[c].visible = cc.effA > 0;
      if (out[c].kind === 'rect') {
        // w/h 为 px 绝对值（不随父链缩放）；缺省退化为 8 * 有效缩放
        var stc = states[out[c].id];
        out[c].w = stc.w != null ? q(stc.w) : q(8 * cc.effS);
        out[c].h = stc.h != null ? q(stc.h) : q(8 * cc.effS);
        // v1.5：圆角半径钳制在 [0, min(w,h)/2]，两后端无需再做二次钳制
        out[c].r = q(Math.max(0, Math.min(stc.r != null ? stc.r : 0, out[c].w / 2, out[c].h / 2)));
      }
    }

    for (var l = 0; l < out.length; l++) {
      var link = out[l];
      if (link.kind !== 'link') continue;
      var def = unitTable[link.id] || {};
      var from = items[def.from] || null;
      var to = items[def.to] || null;
      var p1 = from ? anchorPoint(from, def.fromAnchor || 'center') : { x: 0, y: 0 };
      var p2 = to ? anchorPoint(to, def.toAnchor || 'center') : { x: 0, y: 0 };
      link.x1 = p1.x; link.y1 = p1.y;
      link.x2 = p2.x; link.y2 = p2.y;
      var cFrom = from ? compose(from.id) : null;
      var cTo = to ? compose(to.id) : null;
      var lc = compose(link.id);
      link.depth = Math.max(cFrom ? cFrom.depth : 0, cTo ? cTo.depth : 0);
      link.a = lc ? lc.effA : link.a;
      link.focus = lc ? lc.effFocus : link.focus;
      link.opacity = q(link.a * (link.focus ? 1 : DIM_FACTOR));
      link.visible = link.a > 0;
    }

    // 确定性排序：z 升序 → depth 升序 → id 字典序
    out.sort(function (a, b) {
      if (a.z !== b.z) return a.z - b.z;
      if (a.depth !== b.depth) return a.depth - b.depth;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
    return {
      v: ir.v,
      t: q(t),
      w: ir.w,
      h: ir.h,
      bg: normColor(ir.bg) || '#0d1117',
      dimFactor: DIM_FACTOR,
      units: out
    };
  }

  // 规范化序列化（用于哈希 / golden 比对）
  function canonical(frame) {
    return JSON.stringify(frame);
  }

  return {
    renderFrame: renderFrame,
    canonical: canonical,
    DIM_FACTOR: DIM_FACTOR
  };
});
