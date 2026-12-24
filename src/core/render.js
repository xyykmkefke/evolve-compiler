/* evolve-compiler · 确定性帧内核（唯一真相源）
 * renderFrame(ir, t) -> FrameDesc（纯数据，不画像素）
 * 契约见 src/ir/schema.md v1.1 与 ADR-0002。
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

  var DEFAULTS = { x: 0, y: 0, a: 1, s: 1, focus: true, z: 0, st: null, text: '' };
  var CONTINUOUS = ['x', 'y', 'a', 's'];
  var DISCRETE = ['focus', 'z', 'st', 'text'];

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
      state[p] = q(k0[p] + (k1[p] - k0[p]) * eased);
    }
    for (var j = 0; j < DISCRETE.length; j++) {
      var d = DISCRETE[j];
      state[d] = k0.hold ? k0[d] : (u < 1 ? k0[d] : k1[d]);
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

  function renderFrame(ir, t) {
    var easeTable = byIdTable(ir.ease);
    var styleTable = byIdTable(ir.styles);
    var defaultSt = (Array.isArray(ir.styles) && ir.styles.length > 0 &&
      ir.styles[0] && typeof ir.styles[0].id === 'string') ? ir.styles[0].id : null;
    var units = ir.units || [];
    var byId = indexKeys(ir.keys || []);
    var resolved = Object.create(null);
    for (var i = 0; i < units.length; i++) {
      resolved[units[i].id] = resolveKeys(byId[units[i].id] || [], defaultSt);
    }
    var out = [];
    for (var j = 0; j < units.length; j++) {
      var u = units[j];
      var st = evalUnit(resolved[u.id], t, easeTable);
      if (!st) continue;
      var style = styleTable[st.st] || {};
      var focus = st.focus !== false;
      var visible = st.a > 0;
      out.push({
        id: st.id,
        kind: u.kind,
        x: st.x, y: st.y, a: st.a, s: st.s,
        focus: focus,
        z: st.z,
        st: st.st,
        text: u.kind === 'text' ? st.text : '',
        fill: style.fill || '#ffffff',
        fontFamily: style.fontFamily || 'monospace',
        fontSize: style.fontSize || 16,
        stroke: style.stroke || null,
        strokeWidth: style.strokeWidth || 0,
        // 压暗唯一由 core 依 focus 推导，发射器不得自行解释
        opacity: q(st.a * (focus ? 1 : DIM_FACTOR)),
        visible: visible
      });
    }
    // 确定性排序：z 升序，再 id 字典序
    out.sort(function (a, b) {
      if (a.z !== b.z) return a.z - b.z;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });
    return {
      v: ir.v,
      t: q(t),
      w: ir.w,
      h: ir.h,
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
