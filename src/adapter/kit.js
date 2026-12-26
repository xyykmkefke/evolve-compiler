/* evolve-compiler · 领域无关 Adapter SDK（纯通用原语）
 * stableKeys / gridLayout / handover
 * 契约见 docs/adapter-contract.md 与 ADR-0004；本模块不关心任何内容形态。
 * 纯函数：无 Date.now / 随机 / 可变状态 / DOM 或字体读取 / 第三方依赖。
 */
(function (root, factory) {
  var api = factory();
  root.EvolveKit = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function isFiniteNum(v) {
    return typeof v === 'number' && isFinite(v);
  }

  function isInt(v) {
    return isFiniteNum(v) && Math.floor(v) === v;
  }

  function isPoint(p) {
    return !!p && typeof p === 'object' && !Array.isArray(p) &&
      isFiniteNum(p.x) && isFiniteNum(p.y);
  }

  function hintOf(keyOf, item, index, list) {
    var hint = keyOf(item, index, list);
    if (typeof hint !== 'string' || hint === '') {
      throw new TypeError('stableKeys: keyOf 必须为第 ' + index + ' 项返回非空字符串');
    }
    return hint;
  }

  // 稳定身份映射：before 既有 key 保留，after 新增项分配不与任何既有/提示 key 冲突的确定性新 key
  function stableKeys(before, after, keyOf) {
    if (!Array.isArray(before) || !Array.isArray(after)) {
      throw new TypeError('stableKeys: before 与 after 必须是数组');
    }
    if (typeof keyOf !== 'function') {
      throw new TypeError('stableKeys: 必须提供合法的 keyOf 函数（显式 key 提取函数）');
    }

    var reserved = Object.create(null);
    var prior = Object.create(null);
    var beforeKeys = [];
    for (var i = 0; i < before.length; i++) {
      var bh = hintOf(keyOf, before[i], i, before);
      beforeKeys.push(bh);
      reserved[bh] = true;
      prior[bh] = true;
    }
    var afterHints = [];
    for (var j = 0; j < after.length; j++) {
      var ah = hintOf(keyOf, after[j], j, after);
      afterHints.push(ah);
      reserved[ah] = true;
    }

    var claimed = Object.create(null);
    var keys = [];
    var retained = [];
    var fresh = [];
    var counter = 1;

    function allocate() {
      while (reserved['k' + counter] || claimed['k' + counter]) counter++;
      var id = 'k' + counter;
      claimed[id] = true;
      counter++;
      return id;
    }

    for (var k = 0; k < after.length; k++) {
      var hint = afterHints[k];
      // 1:1 身份模型：同一既有 key 只由 after 中首项继承，重复提示分配新 key
      if (prior[hint] && !claimed[hint]) {
        claimed[hint] = true;
        keys.push(hint);
        retained.push(hint);
      } else {
        var id = allocate();
        keys.push(id);
        fresh.push(id);
      }
    }

    return {
      keys: keys,
      beforeKeys: beforeKeys,
      retained: retained,
      fresh: fresh
    };
  }

  // 固定度量的等宽网格：返回纯函数 (row, col) => {x, y}（绝对 px，不读 DOM/字体）
  function gridLayout(spec) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      throw new TypeError('gridLayout: 必须提供 {x, y, colWidth, rowHeight}');
    }
    var x0 = spec.x, y0 = spec.y, colWidth = spec.colWidth, rowHeight = spec.rowHeight;
    if (!isFiniteNum(x0) || !isFiniteNum(y0) ||
        !isFiniteNum(colWidth) || !isFiniteNum(rowHeight)) {
      throw new TypeError('gridLayout: x/y/colWidth/rowHeight 必须是有限数值');
    }
    if (colWidth <= 0 || rowHeight <= 0) {
      throw new RangeError('gridLayout: colWidth 与 rowHeight 必须为正数');
    }
    // 构造时冻结标量，后续修改 spec 不影响已返回函数
    return function (row, col) {
      if (!isFiniteNum(row) || !isFiniteNum(col) || row < 0 || col < 0) {
        throw new RangeError('gridLayout: row 与 col 必须是非负有限数值');
      }
      return { x: x0 + col * colWidth, y: y0 + row * rowHeight };
    };
  }

  // ADR-0004 显式身份交接：父 a:1→0 淡出，子首帧位于 parentPos 且 a:0，
  // 末帧位于对应 childPos 且 a:1。仅产出 Key[]，不构造完整 IR。
  function handover(opt) {
    if (!opt || typeof opt !== 'object' || Array.isArray(opt)) {
      throw new TypeError('handover: 必须提供配置对象');
    }
    var parentId = opt.parentId, childIds = opt.childIds;
    var t = opt.t, dur = opt.dur, parentPos = opt.parentPos, childPos = opt.childPos;

    if (typeof parentId !== 'string' || parentId === '') {
      throw new TypeError('handover: parentId 必须是非空字符串');
    }
    if (!Array.isArray(childIds) || childIds.length === 0) {
      throw new TypeError('handover: childIds 必须是非空 id 数组');
    }
    var seen = Object.create(null);
    seen[parentId] = true;
    for (var i = 0; i < childIds.length; i++) {
      if (typeof childIds[i] !== 'string' || childIds[i] === '') {
        throw new TypeError('handover: childIds[' + i + '] 必须是非空字符串');
      }
      if (seen[childIds[i]]) {
        throw new Error('handover: childIds 含重复 id 或与 parentId 冲突: ' + childIds[i]);
      }
      seen[childIds[i]] = true;
    }
    if (!isFiniteNum(t) || t < 0 || !isFiniteNum(dur) || dur <= 0) {
      throw new RangeError('handover: t 必须非负、dur 必须为正（单位 ms）');
    }
    if (!isPoint(parentPos)) {
      throw new TypeError('handover: parentPos 必须是 {x, y} 有限数值点');
    }
    if (!Array.isArray(childPos) || childPos.length !== childIds.length) {
      throw new TypeError('handover: childPos 必须是与 childIds 等长的点数组');
    }
    for (var j = 0; j < childPos.length; j++) {
      if (!isPoint(childPos[j])) {
        throw new TypeError('handover: childPos[' + j + '] 必须是 {x, y} 有限数值点');
      }
    }

    var common = {};
    if (opt.style !== undefined) {
      if (typeof opt.style !== 'string' || opt.style === '') {
        throw new TypeError('handover: style 必须是非空样式 id');
      }
      common.st = opt.style;
    }
    if (opt.focus !== undefined) {
      if (typeof opt.focus !== 'boolean') {
        throw new TypeError('handover: focus 必须是布尔值');
      }
      common.focus = opt.focus;
    }
    if (opt.z !== undefined) {
      if (!isInt(opt.z)) {
        throw new TypeError('handover: z 必须是整数');
      }
      common.z = opt.z;
    }
    var motion = {};
    if (opt.ease !== undefined) {
      if (typeof opt.ease !== 'string' || opt.ease === '') {
        throw new TypeError('handover: ease 必须是非空缓动 id');
      }
      motion.e = opt.ease;
    }
    if (opt.hold !== undefined) {
      if (typeof opt.hold !== 'boolean') {
        throw new TypeError('handover: hold 必须是布尔值');
      }
      motion.hold = opt.hold;
    }

    var tEnd = t + dur;
    function key(base, start) {
      var k = Object.assign({}, base, common);
      if (start) Object.assign(k, motion);
      return k;
    }

    var out = [];
    // 父单元：显式从 a=1 到 a=0
    out.push(key({ id: parentId, t: t, a: 1 }, true));
    out.push(key({ id: parentId, t: tEnd, a: 0 }, false));
    // 每个子单元：从 parentPos / a=0 位移淡入到对应 childPos / a=1
    for (var c = 0; c < childIds.length; c++) {
      out.push(key({
        id: childIds[c], t: t, x: parentPos.x, y: parentPos.y, a: 0
      }, true));
      out.push(key({
        id: childIds[c], t: tEnd, x: childPos[c].x, y: childPos[c].y, a: 1
      }, false));
    }
    return out;
  }

  // 步序列记账（同行 diffreel 的 steps 心智）：把「每步 过渡 + 停留」的毫秒数累加成绝对时间表。
  // 纯函数；返回 { dur, steps: [{ index, enter, settle, end }] }
  //   enter  = 进入该步（过渡开始）；settle = 过渡结束、该步状态完全就位；end = 停留结束（= 下一步 enter）
  //   steps[0] 的 transition 缺省为 0（前面没有可过渡的状态）；其余缺省取顶层 transition。
  function stepPlan(opt) {
    if (!opt || typeof opt !== 'object' || Array.isArray(opt)) {
      throw new TypeError('stepPlan: 必须提供配置对象');
    }
    var steps = opt.steps;
    if (!Array.isArray(steps) || steps.length === 0) {
      throw new TypeError('stepPlan: steps 必须是非空数组');
    }
    var defaultHold = opt.hold === undefined ? 1000 : opt.hold;
    var defaultTransition = opt.transition === undefined ? 400 : opt.transition;
    var start = opt.start === undefined ? 0 : opt.start;
    if (!isFiniteNum(defaultHold) || defaultHold < 0) {
      throw new RangeError('stepPlan: hold 必须是非负有限数值（ms）');
    }
    if (!isFiniteNum(defaultTransition) || defaultTransition < 0) {
      throw new RangeError('stepPlan: transition 必须是非负有限数值（ms）');
    }
    if (!isFiniteNum(start) || start < 0) {
      throw new RangeError('stepPlan: start 必须是非负有限数值（ms）');
    }

    var out = [];
    var t = start;
    for (var i = 0; i < steps.length; i++) {
      var st = steps[i];
      if (!st || typeof st !== 'object' || Array.isArray(st)) {
        throw new TypeError('stepPlan: steps[' + i + '] 必须是对象');
      }
      var tr = st.transition === undefined ? (i === 0 ? 0 : defaultTransition) : st.transition;
      var ho = st.hold === undefined ? defaultHold : st.hold;
      if (!isFiniteNum(tr) || tr < 0) {
        throw new RangeError('stepPlan: steps[' + i + '].transition 必须是非负有限数值（ms）');
      }
      if (!isFiniteNum(ho) || ho < 0) {
        throw new RangeError('stepPlan: steps[' + i + '].hold 必须是非负有限数值（ms）');
      }
      var enter = t, settle = t + tr, end = settle + ho;
      out.push({ index: i, enter: enter, settle: settle, end: end });
      t = end;
    }
    return { dur: t, steps: out };
  }

  // 错峰：为同组 n 个元素生成依次推迟的起始时刻（ms）。纯函数，确定性。
  //   opt.interval 缺省 60；opt.start 缺省 0
  function stagger(count, opt) {
    if (!isInt(count) || count < 0) {
      throw new TypeError('stagger: count 必须是非负整数');
    }
    var o = opt || {};
    var interval = o.interval === undefined ? 60 : o.interval;
    var start = o.start === undefined ? 0 : o.start;
    if (!isFiniteNum(interval) || interval < 0) {
      throw new RangeError('stagger: interval 必须是非负有限数值（ms）');
    }
    if (!isFiniteNum(start) || start < 0) {
      throw new RangeError('stagger: start 必须是非负有限数值（ms）');
    }
    var out = [];
    for (var i = 0; i < count; i++) out.push(start + i * interval);
    return out;
  }

  // 设计 token（Adapter 侧美学约定，规范见 docs/design-system.md）：
  //   palette 深色底 + 语义色；fontSize 阶梯；space 4px 网格；
  //   focus.dimFactor 与内核 DIM_FACTOR 一致（0.35，仅作文档/取值参考，压暗仍由 core 推导）；
  //   duration 时长阶梯（ms）；easing 每项可直接放进 ir.ease（带 id）。
  var tokens = {
    palette: {
      bg: '#0d1117', panel: '#161b22', border: '#30363d',
      fg: '#c9d1d9', muted: '#8b949e',
      accent: '#58a6ff', info: '#79c0ff', warn: '#d29922',
      ok: '#3fb950', danger: '#f85149', purple: '#a371f7'
    },
    fontFamily: 'monospace',
    fontSize: { xs: 11, sm: 12, md: 13, lg: 14, xl: 17, xxl: 20 },
    space: [4, 8, 12, 16, 24, 32],
    focus: { dimFactor: 0.35 },
    duration: { quick: 160, normal: 240, slow: 400, hold: 1000 },
    easing: {
      linear: { id: 'linear', type: 'linear' },
      enter: { id: 'enter', type: 'cubic-bezier', args: [0, 0, 0.2, 1] },
      exit: { id: 'exit', type: 'cubic-bezier', args: [0.4, 0, 1, 1] },
      standard: { id: 'standard', type: 'cubic-bezier', args: [0.2, 0, 0, 1] },
      soft: { id: 'soft', type: 'cubic-bezier', args: [0.22, 0.61, 0.36, 1] }
    }
  };

  return {
    stableKeys: stableKeys,
    gridLayout: gridLayout,
    handover: handover,
    stepPlan: stepPlan,
    stagger: stagger,
    tokens: tokens
  };
});
