/* evolve-compiler · 零依赖 SMIL 动画 SVG 导出器（M3）
 * 唯一真相源 EvolveCore.renderFrame(ir, t) → FrameDesc，
 * 再经 EvolvePaint.drawList(frame) / EvolvePaint.paintSVG(frame) 复用同一绘制规则；
 * 本模块不解释 IR、不另写求帧逻辑。
 */
(function (root, factory) {
  var api = factory();
  root.EvolveSVG = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function deps() {
    var core = (typeof EvolveCore !== 'undefined') ? EvolveCore
      : (typeof require === 'function' ? require('../core/render.js') : null);
    var paint = (typeof EvolvePaint !== 'undefined') ? EvolvePaint
      : (typeof require === 'function' ? require('./paint.js') : null);
    if (!core || !paint) throw new Error('EvolveCore / EvolvePaint 不可用');
    return { core: core, paint: paint };
  }

  // 毫秒 → 微秒整数，保证 SMIL begin/dur 为确定性十进制秒数（无浮点长尾）
  function us(ms) { return Math.round(ms * 1000); }

  function secUs(v) {
    var whole = Math.floor(v / 1000000);
    var frac = String(v - whole * 1000000);
    while (frac.length < 6) frac = '0' + frac;
    frac = frac.replace(/0+$/, '');
    return frac ? whole + '.' + frac : String(whole);
  }

  // 取 paintSVG 的绘制主体（剥去 <svg> 外壳，分离全幅底板）
  function frameBody(svg, w, h, bgColor) {
    var openEnd = svg.indexOf('>');
    var closeAt = svg.lastIndexOf('</svg>');
    if (openEnd < 0 || closeAt < 0) throw new Error('paintSVG 输出格式异常');
    var body = svg.slice(openEnd + 1, closeAt);
    var bg = '<rect x="0" y="0" width="' + w + '" height="' + h +
      '" fill="' + (bgColor || '#0d1117') + '"/>';
    if (body.indexOf(bg) !== 0) throw new Error('paintSVG 缺少全幅背景矩形');
    return { bg: bg, body: body.slice(bg.length) };
  }

  function paintAnimatedSVG(ir, opts) {
    opts = opts || {};
    var fps = opts.fps || ir.fps;
    var maxFrames = opts.maxFrames === undefined ? 120 : opts.maxFrames;
    if (!(fps > 0) || !(ir.dur > 0) || !(maxFrames >= 1)) {
      throw new Error('fps / dur / maxFrames 非法');
    }
    var d = deps();
    var stepMs = 1000 / fps;
    // t_i = i * 1000 / fps <= ir.dur
    var total = Math.floor(ir.dur / stepMs + 1e-9) + 1;
    var sampled = total > maxFrames;
    var indices = [];
    if (!sampled) {
      for (var i = 0; i < total; i++) indices.push(i);
    } else if (maxFrames === 1) {
      indices.push(0);
    } else {
      for (var k = 0; k < maxFrames; k++) {
        indices.push(Math.round(k * (total - 1) / (maxFrames - 1)));
      }
    }
    var n = indices.length;

    var parts = ['<svg xmlns="http://www.w3.org/2000/svg" width="' + ir.w +
      '" height="' + ir.h + '" viewBox="0 0 ' + ir.w + ' ' + ir.h + '">'];
    parts.push('<!-- evolve-compiler SMIL: fps=' + fps + ' dur=' + ir.dur +
      'ms total=' + total + ' frames=' + n + ' sampled=' + (sampled ? 'yes' : 'no') + ' -->');

    var begins = [];
    for (var k2 = 0; k2 < n; k2++) {
      begins.push(us(Math.min(ir.dur, indices[k2] * stepMs)));
    }

    for (var f = 0; f < n; f++) {
      var t = Math.min(ir.dur, indices[f] * stepMs);
      var frame = d.core.renderFrame(ir, t);
      var list = d.paint.drawList(frame);
      var painted = frameBody(d.paint.paintSVG(frame), frame.w, frame.h, frame.bg);
      var body = (f === 0 ? painted.bg : '') + painted.body;
      // 校验 drawList 与 paintSVG 逐帧元素数一致（link 含箭头时多一个 polygon）
      var expect = 0;
      for (var j = 0; j < list.length; j++) {
        expect += (list[j].kind === 'link' && list[j].arrow) ? 2 : 1;
      }
      var actual = (painted.body.match(/<(?:text|rect|line|polygon)\b/g) || []).length;
      if (actual !== expect) throw new Error('drawList/paintSVG 元素数不一致');

      var durUs = (f < n - 1)
        ? (begins[f + 1] - begins[f])
        : us(stepMs);
      var sets = '<set attributeName="display" to="inline" begin="' +
        secUs(begins[f]) + ' s" dur="' + secUs(durUs) + ' s" fill="' +
        (f === n - 1 ? 'freeze' : 'remove') + '"/>';
      // 首帧基础 display=inline，在其显示区间结束后显式隐藏，避免底层残留
      if (f === 0 && n > 1) {
        sets += '<set attributeName="display" to="none" begin="' +
          secUs(begins[1]) + ' s" fill="freeze"/>';
      }
      parts.push('<g id="evolve_f_' + f + '" display="' +
        (f === 0 ? 'inline' : 'none') + '">' + body + sets + '</g>');
    }
    parts.push('</svg>');
    return parts.join('');
  }

  return { paintAnimatedSVG: paintAnimatedSVG };
});
