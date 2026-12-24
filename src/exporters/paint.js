/* evolve-compiler · 薄发射器（消费同一 FrameDesc，不解释 IR、不求帧）
 * paintCanvas / paintSVG 共享 drawList(frame)，保证零重复求帧（ADR-0002 / F4）。
 */
(function (root, factory) {
  var api = factory();
  root.EvolvePaint = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 从 FrameDesc 派生规范化绘制指令（唯一映射，两后端共用）
  function drawList(frame) {
    var out = [];
    for (var i = 0; i < frame.units.length; i++) {
      var u = frame.units[i];
      if (!u.visible || u.opacity <= 0) continue;
      out.push({
        kind: u.kind,
        x: u.x, y: u.y, s: u.s,
        opacity: u.opacity,
        fill: u.fill,
        fontFamily: u.fontFamily,
        fontSize: u.fontSize,
        stroke: u.stroke,
        strokeWidth: u.strokeWidth,
        text: u.text
      });
    }
    return out;
  }

  // 两后端共享的绘制几何与描边判定（保证同一 FrameDesc 语义等价）
  function hasStroke(d) {
    return !!d.stroke && d.strokeWidth > 0;
  }

  function scaledFontSize(d) {
    return d.fontSize * d.s;
  }

  function rectSize(d) {
    return 8 * d.s;
  }

  function paintCanvas(ctx, frame) {
    ctx.clearRect(0, 0, frame.w, frame.h);
    var list = drawList(frame);
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      ctx.save();
      ctx.globalAlpha = d.opacity;
      ctx.fillStyle = d.fill;
      var stroke = hasStroke(d);
      if (stroke) {
        ctx.strokeStyle = d.stroke;
        ctx.lineWidth = d.strokeWidth;
      }
      if (d.kind === 'text') {
        ctx.font = scaledFontSize(d) + 'px ' + d.fontFamily;
        ctx.textBaseline = 'top';
        ctx.fillText(d.text, d.x, d.y);
        if (stroke) ctx.strokeText(d.text, d.x, d.y);
      } else if (d.kind === 'rect') {
        var size = rectSize(d);
        ctx.fillRect(d.x, d.y, size, size);
        if (stroke) ctx.strokeRect(d.x, d.y, size, size);
      }
      ctx.restore();
    }
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function paintSVG(frame) {
    var list = drawList(frame);
    // 深色底板与 HTML canvas 的 CSS 背景 #0d1117 一致，保证独立 SVG 可读
    var parts = ['<svg xmlns="http://www.w3.org/2000/svg" width="' + frame.w +
      '" height="' + frame.h + '" viewBox="0 0 ' + frame.w + ' ' + frame.h + '">',
      '<rect x="0" y="0" width="' + frame.w + '" height="' + frame.h +
      '" fill="#0d1117"/>'];
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      var stroke = hasStroke(d);
      var strokeAttrs = stroke
        ? ' stroke="' + esc(d.stroke) + '" stroke-width="' + d.strokeWidth +
          '" stroke-opacity="' + d.opacity + '"'
        : '';
      if (d.kind === 'text') {
        var fs = scaledFontSize(d);
        parts.push('<text x="' + d.x + '" y="' + (d.y + fs) +
          '" fill="' + esc(d.fill) + '" fill-opacity="' + d.opacity +
          '" font-family="' + esc(d.fontFamily) + '" font-size="' + fs + '"' +
          strokeAttrs + '>' + esc(d.text) + '</text>');
      } else if (d.kind === 'rect') {
        var size = rectSize(d);
        parts.push('<rect x="' + d.x + '" y="' + d.y + '" width="' + size +
          '" height="' + size + '" fill="' + esc(d.fill) +
          '" fill-opacity="' + d.opacity + '"' + strokeAttrs + '/>');
      }
    }
    parts.push('</svg>');
    return parts.join('');
  }

  return { drawList: drawList, paintCanvas: paintCanvas, paintSVG: paintSVG };
});
