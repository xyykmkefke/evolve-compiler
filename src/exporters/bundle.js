/* evolve-compiler · 导出层 IR bundle 编解码（零第三方依赖）
 * text 去重字典 + styles/ease 索引 + 按 unit id 分组 t delta + 稀疏列存；
 * 无损确定性，仅在导出 HTML 时编码，不改 IR 契约与帧内核。
 */
(function (root, factory) {
  var api = factory();
  root.EvolveBundle = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var S = ['x','y','a','s','focus','z','st','text','e','hold'], A = 1 << S.length;
  var H = Object.prototype.hasOwnProperty;
  function has(o, k) { return H.call(o, k); }
  function any(o) { for (var k in o) return true; return false; }
  function idx(t) {
    var m = Object.create(null);
    for (var i = 0; i < t.length; i++)
      if (t[i] && typeof t[i].id === 'string' && !has(m, t[i].id)) m[t[i].id] = i;
    return m;
  }

  // 组：[idRef, dts, masks, c0..c9, extras?]；c6/c7/c8 为 delta 索引列
  function encodeIR(ir) {
    ir = ir || {};
    var E = ir.ease || [], T = ir.styles || [], U = ir.units || [], K = ir.keys || [];
    var ei = idx(E), si = idx(T), ui = idx(U), meta = {}, p, i, v;
    for (p in ir)
      if (has(ir, p) && p !== 'ease' && p !== 'styles' && p !== 'units' && p !== 'keys') meta[p] = ir[p];
    var X = [], ti = Object.create(null);
    for (i = 0; i < K.length; i++) {
      v = K[i] && K[i].text;
      if (typeof v === 'string' && !has(ti, v)) { ti[v] = X.length; X.push(v); }
    }
    var byId = Object.create(null), order = [];
    for (i = 0; i < K.length; i++) {
      var id = K[i].id;
      if (!has(byId, id)) { byId[id] = []; order.push(id); }
      byId[id].push(K[i]);
    }
    var G = [];
    for (var g = 0; g < order.length; g++) {
      var gid = order[g], seq = byId[gid], dts = [], masks = [], cols = [], extras = {};
      var last = [0, 0, 0], prev = 0, c;
      for (c = 0; c < S.length; c++) cols.push([]);
      for (var j = 0; j < seq.length; j++) {
        var k = seq[j] || {}, t = k.t, dt = t - prev;
        var mask = (prev + dt === t) ? 0 : A;
        if (mask) dt = t;
        dts.push(dt);
        var vals = [], plain = true;
        for (var q in k) {
          if (!has(k, q) || q === 'id' || q === 't') continue;
          var n = S.indexOf(q), val = k[q];
          if (n < 0) { plain = false; break; }
          if (n === 4 || n === 9) {
            if (typeof val !== 'boolean') { plain = false; break; }
            val = val ? 1 : 0;
          } else if (n === 6 || n === 8) {
            var tb = n === 6 ? si : ei;
            if (typeof val !== 'string' || !has(tb, val)) { plain = false; break; }
            val = tb[val];
          } else if (n === 7) {
            if (typeof val !== 'string') { plain = false; break; }
            val = ti[val];
          }
          vals[n] = val; mask |= 1 << n;
        }
        if (!plain) { mask = 0; vals = []; extras[j] = k; }
        else for (c = 0; c < S.length; c++) {
          if (!(mask & (1 << c))) continue;
          var v = vals[c];
          if (c > 5 && c < 9) { var ci = c - 6, d = v - last[ci]; last[ci] = v; v = d; }
          cols[c].push(v);
        }
        masks.push(mask); prev = t;
      }
      var grp = [has(ui, gid) ? ui[gid] : gid, dts, masks].concat(cols);
      if (any(extras)) grp.push(extras);
      G.push(grp);
    }
    return { m: meta, e: E, s: T, u: U, x: X, k: G };
  }

  function decodeIR(b) {
    b = b || {};
    var E = b.e || [], T = b.s || [], U = b.u || [], X = b.x || [], G = b.k || [];
    var ir = {}, m = b.m || {}, p;
    for (p in m) if (has(m, p)) ir[p] = m[p];
    ir.ease = E; ir.styles = T; ir.units = U;
    var K = [], cur, at = [], g, j, n, c, v;
    for (g = 0; g < G.length; g++) {
      var z = G[g], idRef = z[0], dts = z[1], masks = z[2], ex = z[13] || {};
      var id = typeof idRef === 'number' ? (U[idRef] ? U[idRef].id : idRef) : idRef;
      cur = [0, 0, 0];
      for (c = 0; c < S.length; c++) at[c] = 0;
      var prev = 0;
      for (j = 0; j < dts.length; j++) {
        var mk = masks[j], k = { id: id, t: (mk & A) ? dts[j] : prev + dts[j] };
        for (n = 0; n < S.length; n++) {
          if (!(mk & (1 << n))) continue;
          v = (z[3 + n] || [])[at[n]++];
          if (n === 4 || n === 9) v = v === 1 ? true : false;
          else if (n > 5 && n < 9) {
            var ci = n - 6;
            cur[ci] += v;
            v = n === 6 ? T[cur[ci]].id : (n === 7 ? X[cur[ci]] : E[cur[ci]].id);
          }
          k[S[n]] = v;
        }
        if (has(ex, j))
          for (p in ex[j]) if (has(ex[j], p)) k[p] = ex[j][p];
        K.push(k); prev = k.t;
      }
    }
    ir.keys = K;
    return ir;
  }

  return { encodeIR: encodeIR, decodeIR: decodeIR };
});
