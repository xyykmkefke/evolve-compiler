/* evolve-compiler · 薄发射器（消费同一 FrameDesc，不解释 IR、不求帧）
 * paintCanvas / paintSVG 共享 drawList(frame)，保证零重复求帧（ADR-0002 / F4）。
 * schema v1.3：透传 depth/parent/x1/y1/x2/y2/arrow 与 w/h，并一致绘制 link；
 * rect 几何取 FrameDesc 的 w/h（缺省退化为 8*s），两后端字段等价。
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
        depth: u.depth,
        parent: u.parent,
        x: u.x, y: u.y, s: u.s,
        w: u.w, h: u.h,
        opacity: u.opacity,
        fill: u.fill,
        fontFamily: u.fontFamily,
        fontSize: u.fontSize,
        stroke: u.stroke,
        strokeWidth: u.strokeWidth,
        text: u.text,
        x1: u.x1,
        y1: u.y1,
        x2: u.x2,
        y2: u.y2,
        arrow: u.arrow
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

  // link 的颜色与线宽：stroke 优先、否则用 fill；线宽缺省 1
  function linkColor(d) {
    return d.stroke || d.fill;
  }

  function linkWidth(d) {
    return d.strokeWidth || 1;
  }

  function q4(v) {
    return Math.round(v * 10000) / 10000;
  }

  // 两后端共享的箭头翼点几何（以终点为顶点，返回两条短线/三角形另两点）
  function arrowWings(d) {
    var ang = Math.atan2(d.y2 - d.y1, d.x2 - d.x1);
    var len = Math.max(6, linkWidth(d) * 3);
    var spread = 0.45;
    return [
      [q4(d.x2 - len * Math.cos(ang - spread)), q4(d.y2 - len * Math.sin(ang - spread))],
      [q4(d.x2 - len * Math.cos(ang + spread)), q4(d.y2 - len * Math.sin(ang + spread))]
    ];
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
        var rw = d.w == null ? 8 * d.s : d.w, rh = d.h == null ? 8 * d.s : d.h;
        ctx.fillRect(d.x, d.y, rw, rh);
        if (stroke) ctx.strokeRect(d.x, d.y, rw, rh);
      } else if (d.kind === 'link') {
        ctx.strokeStyle = linkColor(d);
        ctx.lineWidth = linkWidth(d);
        ctx.beginPath();
        ctx.moveTo(d.x1, d.y1);
        ctx.lineTo(d.x2, d.y2);
        if (d.arrow) {
          var wings = arrowWings(d);
          ctx.moveTo(wings[0][0], wings[0][1]);
          ctx.lineTo(d.x2, d.y2);
          ctx.moveTo(wings[1][0], wings[1][1]);
          ctx.lineTo(d.x2, d.y2);
        }
        ctx.stroke();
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
        var rw = d.w == null ? 8 * d.s : d.w, rh = d.h == null ? 8 * d.s : d.h;
        parts.push('<rect x="' + d.x + '" y="' + d.y + '" width="' + rw +
          '" height="' + rh + '" fill="' + esc(d.fill) +
          '" fill-opacity="' + d.opacity + '"' + strokeAttrs + '/>');
      } else if (d.kind === 'link') {
        var color = linkColor(d);
        var lw = linkWidth(d);
        parts.push('<line x1="' + d.x1 + '" y1="' + d.y1 + '" x2="' + d.x2 +
          '" y2="' + d.y2 + '" stroke="' + esc(color) + '" stroke-width="' + lw +
          '" stroke-opacity="' + d.opacity + '" fill="none"/>');
        if (d.arrow) {
          var w = arrowWings(d);
          parts.push('<polygon points="' + d.x2 + ',' + d.y2 + ' ' +
            w[0][0] + ',' + w[0][1] + ' ' + w[1][0] + ',' + w[1][1] +
            '" fill="' + esc(color) + '" fill-opacity="' + d.opacity + '"/>');
        }
      }
    }
    parts.push('</svg>');
    return parts.join('');
  }

  return { drawList: drawList, paintCanvas: paintCanvas, paintSVG: paintSVG };
});
