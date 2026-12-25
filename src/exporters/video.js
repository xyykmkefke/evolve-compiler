/* evolve-compiler · 浏览器侧视频导出桥接（M4，exporter 侧工具，不进单文件 HTML 产物）
 * 唯一真相源 EvolveCore.renderFrame(ir, t) → FrameDesc，绘制复用 EvolvePaint.paintCanvas(ctx, frame)；
 * 本模块零第三方依赖、不解释 IR、不另写求帧逻辑、不自行实现绘图 API。
 *
 * 宿主注入适配契约（opts.muxerFactory / opts.muxer，均为宿主提供的 mediabunny 适配）：
 *   muxerFactory(width, height, fps) -> muxer | Promise<muxer>   // 可选工厂形式
 *   muxer = {
 *     addVideoChunk(chunk, meta): void | Promise<void>,          // 接收 VideoEncoder output 的EncodedVideoChunk 与 metadata
 *     finalize(): Blob | Promise<Blob> | void                    // 封装容器；返回 Blob 时桥接层可直接下载
 *   }
 * 使用 probeVideoSupport({ muxerFactory }) 可标记 webcodecs 策略；
 * 仅当 VideoEncoder.isConfigSupported 确认编解码器后才走 exportVideoWithWebCodecs。
 * ADR-0003 / ADR-0005：MP4 为条件性承诺，失败一律降级且不产出损坏文件。
 */
(function (root, factory) {
  var api = factory();
  root.EvolveVideo = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 严格按序探测：MP4/AVC → VP9 → VP8 → WebM 通用
  var MIME_PROBES = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E', codec: 'avc1.42E01E', container: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9', codec: 'vp9', container: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', codec: 'vp8', container: 'webm' },
    { mimeType: 'video/webm', codec: null, container: 'webm' }
  ];
  var WCB_CODECS = {
    'avc1.42E01E': 'video/mp4;codecs=avc1.42E01E',
    'vp09.00.10.08': 'video/webm;codecs=vp9',
    'vp8': 'video/webm;codecs=vp8'
  };

  function deps() {
    var core = (typeof EvolveCore !== 'undefined') ? EvolveCore
      : (typeof require === 'function' ? require('../core/render.js') : null);
    var paint = (typeof EvolvePaint !== 'undefined') ? EvolvePaint
      : (typeof require === 'function' ? require('./paint.js') : null);
    if (!core || !paint) throw new Error('EvolveCore / EvolvePaint 不可用');
    return { core: core, paint: paint };
  }

  function msg(e) {
    return (e && e.message) ? e.message : String(e);
  }

  function fallbackResult(opts, reason) {
    return {
      blob: null,
      mimeType: null,
      fallback: (opts && opts.fallback === 'svg') ? 'svg' : 'html',
      reason: reason
    };
  }

  function hasMuxerFactory(opts) {
    if (!opts) return false;
    return typeof opts.muxerFactory === 'function' ||
      typeof opts.muxer === 'function' ||
      !!(opts.mediabunny && typeof opts.mediabunny === 'object');
  }

  function encoderConfig(codec, opts) {
    opts = opts || {};
    var canvas = opts.canvas || {};
    var cfg = {
      codec: codec,
      width: canvas.width || opts.width || 640,
      height: canvas.height || opts.height || 240,
      bitrate: opts.bitrate || 2500000,
      framerate: opts.fps || 30
    };
    if (codec.indexOf('avc1') === 0) cfg.avc = { format: 'avc' };
    return cfg;
  }

  // isConfigSupported 在真实浏览器返回 Promise；同步探测只能辨别“非否定”结果，
  // 异步结果由 exportVideoWithWebCodecs 在编码前再次 await 确认。
  function webcodecsOk(codec, opts) {
    var VE = (typeof VideoEncoder !== 'undefined') ? VideoEncoder : null;
    if (!VE || typeof VE.isConfigSupported !== 'function' || !hasMuxerFactory(opts)) return false;
    try {
      var r = VE.isConfigSupported(encoderConfig(codec, opts));
      if (!r) return false;
      if (typeof r.then === 'function') {
        r.then(function () {}, function () {});
        return true;
      }
      return r.supported !== false;
    } catch (e) {
      return false;
    }
  }

  function webcodecsCodecFor(probe) {
    if (!probe) return null;
    if (probe.codec === 'avc1.42E01E') return probe.codec;
    if (probe.codec === 'vp9') return 'vp09.00.10.08';
    if (probe.codec === 'vp8') return 'vp8';
    return null; // 裸 video/webm 无法推断 WebCodecs 编解码器
  }

  function probeVideoSupport(opts) {
    opts = opts || {};
    var res = { mp4: false, webm: false, codec: null, mimeType: null, strategy: 'none' };
    try {
      var MR = (typeof MediaRecorder !== 'undefined') ? MediaRecorder : null;
      var canProbe = !!(MR && typeof MR.isTypeSupported === 'function');
      var chosen = null;
      if (canProbe) {
        for (var i = 0; i < MIME_PROBES.length; i++) {
          var p = MIME_PROBES[i];
          var ok = false;
          try { ok = !!MR.isTypeSupported(p.mimeType); } catch (e) { ok = false; }
          if (!ok) continue;
          if (p.container === 'mp4') res.mp4 = true; else res.webm = true;
          if (!chosen) chosen = p;
        }
      }

      // 宿主注入 mediabunny muxer 工厂且 WebCodecs 可用时，标记 webcodecs 策略
      if (hasMuxerFactory(opts) && (typeof VideoEncoder !== 'undefined') &&
          typeof VideoEncoder.isConfigSupported === 'function') {
        if (chosen) {
          var c = webcodecsCodecFor(chosen);
          if (c && webcodecsOk(c, opts)) res.strategy = 'webcodecs';
        } else {
          // 无 MediaRecorder 支持时，退而确认 WebCodecs 编解码器能力
          var order = ['avc1.42E01E', 'vp09.00.10.08', 'vp8'];
          for (var k = 0; k < order.length; k++) {
            if (webcodecsOk(order[k], opts)) {
              var wm = WCB_CODECS[order[k]];
              res.strategy = 'webcodecs';
              res.mimeType = wm;
              res.codec = order[k] === 'vp09.00.10.08' ? 'vp9' : order[k];
              if (order[k] === 'avc1.42E01E') res.mp4 = true; else res.webm = true;
              break;
            }
          }
        }
      }
      if (chosen) {
        res.codec = chosen.codec;
        res.mimeType = chosen.mimeType;
      }
      if (res.strategy === 'none' && chosen) res.strategy = 'mediarecorder';
      if (res.strategy === 'none') {
        res.reason = canProbe
          ? '无受支持的 MP4/WebM 录制格式'
          : 'MediaRecorder.isTypeSupported 不可用';
        if (!hasMuxerFactory(opts)) res.reason += '；未注入 mediabunny muxer 工厂';
      }
    } catch (e) {
      res.mp4 = false; res.webm = false; res.codec = null;
      res.mimeType = null; res.strategy = 'none';
      res.reason = '能力探测异常: ' + msg(e);
    }
    return res;
  }

  function frameCount(ir, fps) {
    var step = 1000 / fps;
    return Math.floor(ir.dur / step + 1e-9) + 1;
  }

  // 严格逐帧驱动唯一真相源：t_i = i * 1000 / fps
  function renderAndPaint(d, ir, t, ctx) {
    var frame = d.core.renderFrame(ir, t);
    d.paint.paintCanvas(ctx, frame);
    return frame;
  }

  function wait(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function stopStream(stream) {
    if (!stream || typeof stream.getTracks !== 'function') return;
    try {
      var tracks = stream.getTracks();
      for (var i = 0; i < tracks.length; i++) {
        if (tracks[i] && typeof tracks[i].stop === 'function') tracks[i].stop();
      }
    } catch (e) {}
  }

  function safeStopRecorder(recorder) {
    if (!recorder) return;
    try {
      if (recorder.state !== 'inactive' && typeof recorder.stop === 'function') recorder.stop();
    } catch (e) {}
  }

  function recordVideo(ir, opts) {
    opts = opts || {};
    function fail(reason) {
      safeStopRecorder(recorder);
      stopStream(stream);
      return fallbackResult(opts, reason);
    }
    var recorder = null;
    var stream = null;
    return (async function () {
      try {
        if (!ir || !(ir.dur > 0) || !opts.canvas) return fail('缺少有效的 ir 或 canvas');
        var fps = opts.fps || ir.fps;
        if (!(fps > 0)) return fail('fps 非法');
        var MR = (typeof MediaRecorder !== 'undefined') ? MediaRecorder : null;
        if (!MR || typeof MR.isTypeSupported !== 'function' ||
            typeof opts.canvas.captureStream !== 'function') {
          return fail('MediaRecorder / canvas.captureStream 不可用');
        }
        var probe = probeVideoSupport({ canvas: opts.canvas, fps: fps });
        var mimeType = opts.mimeType || probe.mimeType;
        if (!mimeType) return fail('探测不支持视频录制: ' + (probe.reason || '无可用 MIME'));
        try {
          if (!MR.isTypeSupported(mimeType)) return fail('MIME 不受支持: ' + mimeType);
        } catch (e) {
          return fail('MIME 探测异常: ' + msg(e));
        }
        var ctx = opts.canvas.getContext && opts.canvas.getContext('2d');
        if (!ctx) return fail('canvas.getContext("2d") 不可用');
        var d = deps();
        var step = 1000 / fps;
        var total = frameCount(ir, fps);
        stream = opts.canvas.captureStream(fps);
        var chunks = [];
        try {
          recorder = new MR(stream, { mimeType: mimeType });
        } catch (e) {
          return fail('MediaRecorder 构造失败: ' + msg(e));
        }
        var done = new Promise(function (resolve, reject) {
          recorder.ondataavailable = function (ev) {
            if (ev && ev.data && ev.data.size > 0) chunks.push(ev.data);
          };
          recorder.onerror = function (ev) {
            reject(new Error('MediaRecorder 错误: ' + msg(ev && (ev.error || ev))));
          };
          recorder.onstop = function () { resolve(); };
        });
        done.catch(function () {}); // 避免帧循环期间的错误成为未处理拒绝
        recorder.start();
        for (var i = 0; i < total; i++) {
          var t = i * step;
          renderAndPaint(d, ir, t, ctx);
          if (typeof opts.onProgress === 'function') {
            opts.onProgress({ frame: i + 1, total: total, t: t });
          }
          await wait(step); // 让 captureStream 采集刚绘制的这一帧
        }
        safeStopRecorder(recorder);
        await done;
        stopStream(stream);
        var actualType = recorder.mimeType || mimeType;
        var blob = new Blob(chunks, { type: actualType });
        if (!blob || blob.size <= 0) return fail('录制结果为空，拒绝产出损坏文件');
        return { blob: blob, mimeType: actualType, frames: total, bytes: blob.size };
      } catch (e) {
        return fail('录制异常: ' + msg(e));
      }
    })();
  }

  async function pickCodec(opts) {
    var candidates = opts.codec ? [opts.codec] : ['avc1.42E01E', 'vp09.00.10.08', 'vp8'];
    if (typeof VideoEncoder === 'undefined' ||
        typeof VideoEncoder.isConfigSupported !== 'function') {
      return candidates[0] || null;
    }
    for (var i = 0; i < candidates.length; i++) {
      try {
        var r = await VideoEncoder.isConfigSupported(encoderConfig(candidates[i], opts));
        if (r && r.supported) return candidates[i];
      } catch (e) {}
    }
    return null;
  }

  function exportVideoWithWebCodecs(ir, opts) {
    opts = opts || {};
    var recorder = null;
    var stream = null;
    function fail(reason) {
      safeStopRecorder(recorder);
      stopStream(stream);
      return fallbackResult(opts, reason);
    }
    return (async function () {
      try {
        var muxer = opts.muxer;
        if (opts.muxerFactory && !muxer) {
          muxer = await opts.muxerFactory(
            (opts.canvas && opts.canvas.width) || (ir && ir.w),
            (opts.canvas && opts.canvas.height) || (ir && ir.h),
            (opts.fps || (ir && ir.fps)) || 30
          );
        }
        if (!muxer || typeof muxer.addVideoChunk !== 'function') {
          return fail('未注入 muxer（需提供 addVideoChunk / finalize 适配 mediabunny）');
        }
        if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
          return fail('WebCodecs 不可用（缺少 VideoEncoder / VideoFrame）');
        }
        if (!ir || !(ir.dur > 0) || !opts.canvas) return fail('缺少有效的 ir 或 canvas');
        var fps = opts.fps || ir.fps;
        if (!(fps > 0)) return fail('fps 非法');
        var ctx = opts.canvas.getContext && opts.canvas.getContext('2d');
        if (!ctx) return fail('canvas.getContext("2d") 不可用');
        var codec = await pickCodec(opts);
        if (!codec) return fail('VideoEncoder.isConfigSupported 未确认可用编解码器');
        var d = deps();
        var encoderError = null;
        var pendingWrites = [];
        var encoder = new VideoEncoder({
          output: function (chunk, meta) {
            // 宿主 muxer 的 addVideoChunk 可能是异步（如 mediabunny 的 source.add），
            // VideoEncoder 的 output 回调不等待返回值，因此必须收集 Promise 并在 finalize 前 await，
            // 否则高负载下最后一次写入可能未完成就 finalize，导致丢帧或容器损坏。
            var p = muxer.addVideoChunk(chunk, meta);
            if (p && typeof p.then === 'function') pendingWrites.push(p);
            return p;
          },
          error: function (e) { encoderError = e; }
        });
        encoder.configure({
          codec: codec,
          width: opts.canvas.width || ir.w,
          height: opts.canvas.height || ir.h,
          bitrate: opts.bitrate || 2500000,
          framerate: fps
        });
        var step = 1000 / fps;
        var total = frameCount(ir, fps);
        var keyInterval = Math.max(1, Math.round(fps));
        for (var i = 0; i < total; i++) {
          var t = i * step;
          renderAndPaint(d, ir, t, ctx);
          var vf = new VideoFrame(opts.canvas, { timestamp: Math.round(t * 1000) });
          encoder.encode(vf, { keyFrame: (i % keyInterval) === 0 });
          if (typeof vf.close === 'function') vf.close();
        }
        await encoder.flush();
        // 等待所有异步 addVideoChunk 完成后再 finalize（同步宿主的 pendingWrites 为空，无副作用）
        if (pendingWrites.length) await Promise.all(pendingWrites);
        if (encoderError) throw encoderError;
        var finalized = (typeof muxer.finalize === 'function') ? await muxer.finalize() : null;
        var blob = (finalized && typeof finalized.size === 'number') ? finalized
          : (muxer.blob && typeof muxer.blob.size === 'number' ? muxer.blob : null);
        var mimeType = opts.mimeType ||
          (codec.indexOf('avc1') === 0 ? 'video/mp4;codecs=' + codec : 'video/webm;codecs=' + codec);
        return {
          blob: blob,
          mimeType: mimeType,
          frames: total,
          bytes: blob ? blob.size : 0
        };
      } catch (e) {
        return fail('WebCodecs 导出异常: ' + msg(e));
      }
    })();
  }

  return {
    probeVideoSupport: probeVideoSupport,
    recordVideo: recordVideo,
    exportVideoWithWebCodecs: exportVideoWithWebCodecs
  };
});
