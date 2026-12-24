#!/usr/bin/env python3
"""M4 浏览器侧视频导出桥接自动化测试（Python 标准库 + Node Web API stub）。

运行：python -m unittest discover -s tests -v
注意：Node stub 仅验证能力探测顺序、降级链与逐帧驱动逻辑；
真实 MP4/WebM 编码需要具备 WebCodecs / MediaRecorder 的浏览器环境实测。
"""
import json
import math
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CORE = ROOT / "src" / "core" / "render.js"
PAINT = ROOT / "src" / "exporters" / "paint.js"
VIDEO = ROOT / "src" / "exporters" / "video.js"
BUILD = ROOT / "scripts" / "build.js"
DEMO = ROOT / "examples" / "m4-export-demo.html"

MIME_MP4 = "video/mp4;codecs=avc1.42E01E"
MIME_VP9 = "video/webm;codecs=vp9"
MIME_VP8 = "video/webm;codecs=vp8"
MIME_WEBM = "video/webm"
PROBE_ORDER = [MIME_MP4, MIME_VP9, MIME_VP8, MIME_WEBM]

STUBS = r"""
  // Node Web API stub：仅模拟探测/录制/编码接口，不做真实编码
  function makeEnv(cfg) {
    cfg = cfg || {};
    var log = {
      probes: [], recorders: 0, started: 0, stopped: 0, blobs: [],
      capturedStreams: [], tracksStopped: 0,
      renderCalls: [], renderedFrames: [], paintCalls: [], progress: [],
      configProbes: [], encoderConfigs: [], encoded: [], closedFrames: 0, finalized: 0
    };
    var origRender = core.renderFrame;
    var origPaint = paint.paintCanvas;
    core.renderFrame = function (ir, t) {
      log.renderCalls.push(t);
      var f = origRender(ir, t);
      log.renderedFrames.push(f);
      return f;
    };
    paint.paintCanvas = function (ctx, frame) {
      log.paintCalls.push(frame);
      return origPaint(ctx, frame);
    };
    var ctx = {
      clearRect: function () {}, save: function () {}, restore: function () {},
      fillRect: function () {}, strokeRect: function () {},
      fillText: function () {}, strokeText: function () {},
      beginPath: function () {}, moveTo: function () {}, lineTo: function () {}, stroke: function () {}
    };
    var canvas = {
      width: cfg.width || 320,
      height: cfg.height || 120,
      getContext: function () { return cfg.noContext ? null : ctx; },
      captureStream: function (fps) {
        log.capturedStreams.push(fps);
        return { getTracks: function () {
          return [{ stop: function () { log.tracksStopped++; } }];
        } };
      }
    };
    if (cfg.noCaptureStream) delete canvas.captureStream;

    delete global.MediaRecorder;
    delete global.VideoEncoder;
    delete global.VideoFrame;
    if (cfg.mediaRecorder !== false) {
      global.MediaRecorder = function (stream, opts) {
        log.recorders++;
        var self = this;
        this.stream = stream;
        this.mimeType = (opts && opts.mimeType) || 'video/webm';
        this.state = 'inactive';
        this.ondataavailable = null; this.onstop = null; this.onerror = null;
        this.start = function () {
          log.started++;
          if (cfg.failStart) throw new Error('MediaRecorder.start 故障');
          self.state = 'recording';
        };
        this.stop = function () {
          log.stopped++;
          self.state = 'inactive';
          if (cfg.recorderError && self.onerror) {
            self.onerror({ error: new Error('编码中断') });
          }
          if (cfg.failStop) throw new Error('MediaRecorder.stop 故障');
          if (!cfg.emptyData) {
            var b = new Blob([new Uint8Array(cfg.chunkBytes || 128)], { type: self.mimeType });
            log.blobs.push(b);
            if (self.ondataavailable) self.ondataavailable({ data: b });
          }
          if (self.onstop) self.onstop();
        };
      };
      global.MediaRecorder.isTypeSupported = function (m) {
        log.probes.push(m);
        if (cfg.throwProbe) throw new Error('isTypeSupported 故障');
        return (cfg.supported || []).indexOf(m) >= 0;
      };
    }
    if (cfg.videoEncoder !== false) {
      global.VideoEncoder = function (init) {
        log.encoderConfigs.push({ kind: 'ctor' });
        this.output = init.output;
        this.error = init.error;
        this.configure = function (c) { log.encoderConfigs.push(c); };
        this.encode = function (frame, opts) {
          log.encoded.push({
            timestamp: frame.timestamp,
            keyFrame: !!(opts && opts.keyFrame)
          });
          this.output({ type: opts && opts.keyFrame ? 'key' : 'delta', timestamp: frame.timestamp },
                      { codec: log.encoderConfigs[1] && log.encoderConfigs[1].codec });
        };
        this.flush = function () { return Promise.resolve(); };
        this.close = function () {};
      };
      global.VideoEncoder.isConfigSupported = function (c) {
        log.configProbes.push(c.codec);
        if (cfg.throwConfigProbe) throw new Error('isConfigSupported 故障');
        var ok = (cfg.wcbCodecs || ['avc1.42E01E']).indexOf(c.codec) >= 0;
        return cfg.asyncConfigProbe ? Promise.resolve({ supported: ok }) : { supported: ok };
      };
    }
    if (cfg.videoFrame !== false) {
      global.VideoFrame = function (source, init) {
        this.source = source;
        this.timestamp = init.timestamp;
        this.close = function () { log.closedFrames++; };
      };
    }
    var muxer = null;
    if (cfg.muxer) {
      muxer = {
        chunks: [],
        addVideoChunk: function (chunk, meta) { this.chunks.push({ chunk: chunk, meta: meta }); },
        finalize: function () {
          log.finalized++;
          return new Blob([new Uint8Array(this.chunks.length * 32 + 16)],
                          { type: cfg.muxerType || 'video/mp4' });
        }
      };
    }
    return { log: log, canvas: canvas, ctx: ctx, muxer: muxer };
  }

  function smallIR(overrides) {
    return Object.assign({
      v: 1, w: 320, h: 120, fps: 20, dur: 150,
      ease: [{ id: 'lin', type: 'linear' }],
      styles: [{ id: 's', fill: '#ffffff', fontFamily: 'monospace', fontSize: 12 }],
      units: [{ id: 'u', kind: 'text' }],
      keys: [
        { id: 'u', t: 0, x: 0, y: 0, a: 1, s: 1, focus: true, st: 's', text: 'ok', e: 'lin' },
        { id: 'u', t: 150, x: 100, y: 0, a: 1, s: 1, focus: true, st: 's', text: 'ok' }
      ]
    }, overrides || {});
  }
"""

HELPERS = r"""
  const core = require(__CORE__);
  const paint = require(__PAINT__);
  const video = require(__VIDEO__);
""".replace("__CORE__", json.dumps(str(CORE))) \
  .replace("__PAINT__", json.dumps(str(PAINT))) \
  .replace("__VIDEO__", json.dumps(str(VIDEO)))


def node_result(body: str):
    script = "(async function(){\n" + HELPERS + STUBS + "\n" + body + "\n})()"
    r = subprocess.run(
        ["node", "-e", script + ".then(function(v){"
         "console.log('__M4_JSON__' + JSON.stringify(v));}).catch(function(e){"
         "console.error(e && e.stack || e); process.exit(1);});"],
        cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise AssertionError("node 失败:\n" + r.stdout + "\n" + r.stderr)
    lines = [ln for ln in r.stdout.splitlines() if ln.startswith("__M4_JSON__")]
    assert len(lines) == 1, r.stdout
    return json.loads(lines[0][len("__M4_JSON__"):])


def expected_times(fps=20, dur=150):
    step = 1000 / fps
    total = math.floor(dur / step + 1e-9) + 1
    return [i * step for i in range(total)]


class M4VideoBridgeTests(unittest.TestCase):
    def test_probe_mp4_supported_and_order(self):
        """MP4 可用：按锁定顺序探测四项，返回 mp4 / avc1 / mediarecorder。"""
        out = node_result(r"""
          var e = makeEnv({ supported: ['video/mp4;codecs=avc1.42E01E'] });
          return { res: video.probeVideoSupport({}), probes: e.log.probes };
        """)
        self.assertEqual(out["probes"], PROBE_ORDER)
        self.assertEqual(out["res"], {
            "mp4": True, "webm": False, "codec": "avc1.42E01E",
            "mimeType": MIME_MP4, "strategy": "mediarecorder"
        })

    def test_probe_vp9_fallback_chain(self):
        """仅 VP9 / 仅 VP8 / 仅通用 WebM 时按序降级，mp4=false。"""
        cases = [
            ([MIME_VP9], False, True, "vp9", MIME_VP9),
            ([MIME_VP8], False, True, "vp8", MIME_VP8),
            ([MIME_WEBM], False, True, None, MIME_WEBM),
            ([MIME_MP4, MIME_VP9], True, True, "avc1.42E01E", MIME_MP4),
        ]
        for supported, mp4, webm, codec, mime in cases:
            with self.subTest(supported=supported):
                out = node_result(
                    "var e = makeEnv({ supported: " + json.dumps(supported) + " });"
                    "return { res: video.probeVideoSupport({}), probes: e.log.probes };")
                self.assertEqual(out["probes"], PROBE_ORDER)
                self.assertEqual(out["res"]["mp4"], mp4)
                self.assertEqual(out["res"]["webm"], webm)
                self.assertEqual(out["res"]["codec"], codec)
                self.assertEqual(out["res"]["mimeType"], mime)
                self.assertEqual(out["res"]["strategy"], "mediarecorder")

    def test_probe_all_unsupported_and_throwing_never_throw(self):
        """全不支持或探测函数抛异常时：strategy=none 且返回结构化 reason。"""
        for cfg in ({"supported": []}, {"throwProbe": True}, {"mediaRecorder": False}):
            with self.subTest(cfg=cfg):
                out = node_result(
                    "var e = makeEnv(" + json.dumps(cfg) + ");"
                    "return { res: video.probeVideoSupport({}), probes: e.log.probes };")
                res = out["res"]
                self.assertFalse(res["mp4"])
                self.assertFalse(res["webm"])
                self.assertIsNone(res["codec"])
                self.assertIsNone(res["mimeType"])
                self.assertEqual(res["strategy"], "none")
                self.assertTrue(res.get("reason"))
                self.assertLessEqual(len(out["probes"]), len(PROBE_ORDER))

    def test_probe_webcodecs_strategy_with_injected_muxer_factory(self):
        """注入 muxer 工厂且 VideoEncoder.isConfigSupported 可用时标记 webcodecs 策略。"""
        out = node_result(r"""
          var e = makeEnv({ supported: [__MP4__], wcbCodecs: ['avc1.42E01E'] });
          var res = video.probeVideoSupport({ muxerFactory: function(){ return e.muxer; } });
          return { res: res, probes: e.log.probes, configProbes: e.log.configProbes };
        """.replace("__MP4__", json.dumps(MIME_MP4)))
        self.assertEqual(out["res"]["strategy"], "webcodecs")
        self.assertEqual(out["res"]["mimeType"], MIME_MP4)
        self.assertEqual(out["res"]["codec"], "avc1.42E01E")
        self.assertEqual(out["probes"], PROBE_ORDER)
        self.assertIn("avc1.42E01E", out["configProbes"])

        # 异步 isConfigSupported（真实浏览器形态）亦不抛异常
        async_out = node_result(r"""
          var e = makeEnv({ supported: [__VP9__], asyncConfigProbe: true,
                            wcbCodecs: ['vp09.00.10.08'] });
          return { res: video.probeVideoSupport({ muxerFactory: function(){ return e.muxer; } }) };
        """.replace("__VP9__", json.dumps(MIME_VP9)))
        self.assertEqual(async_out["res"]["strategy"], "webcodecs")
        self.assertEqual(async_out["res"]["mimeType"], MIME_VP9)

    def test_record_video_strict_frame_sequence(self):
        """recordVideo 严格逐帧调用 renderFrame / paintCanvas，返回 blob/mimeType/frames/bytes。"""
        out = node_result(r"""
          var e = makeEnv({ supported: [__VP9__], chunkBytes: 256 });
          var ir = smallIR();
          var progress = [];
          var res = await video.recordVideo(ir, {
            canvas: e.canvas,
            onProgress: function (p) { progress.push(p); }
          });
          return {
            res: {
              blob: !!res.blob, mimeType: res.mimeType,
              frames: res.frames, bytes: res.bytes, type: res.blob && res.blob.type
            },
            progress: progress,
            renderCalls: e.log.renderCalls,
            paintSameAsRender: e.log.paintCalls.length === e.log.renderedFrames.length &&
              e.log.paintCalls.every(function (f, i) { return f === e.log.renderedFrames[i]; }),
            capturedStreams: e.log.capturedStreams,
            started: e.log.started, stopped: e.log.stopped, tracksStopped: e.log.tracksStopped
          };
        """.replace("__VP9__", json.dumps(MIME_VP9)))
        expected = expected_times()
        self.assertEqual(out["res"]["blob"], True)
        self.assertEqual(out["res"]["mimeType"], MIME_VP9)
        self.assertEqual(out["res"]["type"], MIME_VP9)
        self.assertEqual(out["res"]["frames"], len(expected))
        self.assertEqual(out["res"]["bytes"], 256)
        self.assertEqual(out["renderCalls"], expected)
        self.assertTrue(out["paintSameAsRender"])
        self.assertEqual(out["capturedStreams"], [20])
        self.assertEqual([p["t"] for p in out["progress"]], expected)
        self.assertEqual([p["frame"] for p in out["progress"]], list(range(1, len(expected) + 1)))
        self.assertEqual(out["started"], 1)
        self.assertEqual(out["stopped"], 1)
        self.assertEqual(out["tracksStopped"], 1)

    def test_record_video_custom_fps_and_mime_type(self):
        """默认 fps = ir.fps；显式 fps/mimeType 覆盖时逐帧 t_i 仍为 i*1000/fps。"""
        out = node_result(r"""
          var e = makeEnv({ supported: [__VP8__, __VP9__] });
          var ir = smallIR({ fps: 10, dur: 200 });
          var res = await video.recordVideo(ir, { canvas: e.canvas, fps: 50 });
          return { times: e.log.renderCalls, frames: res.frames, mimeType: res.mimeType };
        """.replace("__VP8__", json.dumps(MIME_VP8)).replace("__VP9__", json.dumps(MIME_VP9)))
        self.assertEqual(out["times"], expected_times(50, 200))
        self.assertEqual(out["frames"], len(out["times"]))
        self.assertEqual(out["mimeType"], MIME_VP9)  # 探测顺序优先 VP9

    def test_record_video_unsupported_returns_fallback_zero_writes(self):
        """探测不支持 / 缺少 captureStream / 非法 mimeType：blob=null、零写入、零录制。"""
        cases = [
            {"supported": []},
            {"mediaRecorder": False},
            {"supported": [MIME_VP9], "noCaptureStream": True},
            {"supported": [MIME_VP9], "noContext": True},
        ]
        for cfg in cases:
            with self.subTest(cfg=cfg):
                out = node_result(
                    "var e = makeEnv(" + json.dumps(cfg) + ");"
                    "var res = await video.recordVideo(smallIR(), { canvas: e.canvas });"
                    "return { res: res, recorders: e.log.recorders, blobs: e.log.blobs.length,"
                    " renders: e.log.renderCalls.length };")
                res = out["res"]
                self.assertIsNone(res["blob"])
                self.assertIsNone(res["mimeType"])
                self.assertEqual(res["fallback"], "html")
                self.assertTrue(res["reason"])
                self.assertEqual(out["recorders"], 0)
                self.assertEqual(out["blobs"], 0)
                self.assertEqual(out["renders"], 0)

    def test_record_video_exception_returns_fallback_no_corrupt_blob(self):
        """录制异常（start 故障 / dataavailable 错误 / onProgress 抛错）不产出损坏 blob。"""
        for cfg, extra in [
            ({"supported": [MIME_VP9], "failStart": True}, "{}"),
            ({"supported": [MIME_VP9], "recorderError": True, "emptyData": True}, "{}"),
            ({"supported": [MIME_VP9], "emptyData": True},
             "{ onProgress: function(){ throw new Error('progress 故障'); } }"),
        ]:
            with self.subTest(cfg=cfg):
                out = node_result(
                    "var e = makeEnv(" + json.dumps(cfg) + ");"
                    "var opts = Object.assign({ canvas: e.canvas }, " + extra + ");"
                    "var res = await video.recordVideo(smallIR(), opts);"
                    "return { res: res, blobs: e.log.blobs.length };")
                self.assertIsNone(out["res"]["blob"])
                self.assertIsNone(out["res"]["mimeType"])
                self.assertEqual(out["res"]["fallback"], "html")
                self.assertTrue(out["res"]["reason"])
                self.assertEqual(out["blobs"], 0)

    def test_webcodecs_with_muxer_drives_chunks_per_frame(self):
        """注入 muxer 时逐帧 renderFrame/paintCanvas → VideoFrame → VideoEncoder → addVideoChunk。"""
        out = node_result(r"""
          var e = makeEnv({ muxer: true, wcbCodecs: ['avc1.42E01E'] });
          var res = await video.exportVideoWithWebCodecs(smallIR(), {
            muxer: e.muxer, canvas: e.canvas
          });
          return {
            res: { blob: !!res.blob, mimeType: res.mimeType, frames: res.frames, bytes: res.bytes },
            times: e.log.renderCalls,
            paintSameAsRender: e.log.paintCalls.length === e.log.renderedFrames.length &&
              e.log.paintCalls.every(function (f, i) { return f === e.log.renderedFrames[i]; }),
            encoded: e.log.encoded,
            chunks: e.muxer.chunks.length,
            finalized: e.log.finalized,
            closedFrames: e.log.closedFrames,
            configProbes: e.log.configProbes
          };
        """)
        expected = expected_times()
        self.assertTrue(out["res"]["blob"])
        self.assertEqual(out["res"]["mimeType"], MIME_MP4)
        self.assertEqual(out["res"]["frames"], len(expected))
        self.assertGreater(out["res"]["bytes"], 0)
        self.assertEqual(out["times"], expected)
        self.assertTrue(out["paintSameAsRender"])
        self.assertEqual([x["timestamp"] for x in out["encoded"]],
                         [round(t * 1000) for t in expected])
        self.assertEqual(out["chunks"], len(expected))
        self.assertEqual(out["finalized"], 1)
        self.assertEqual(out["closedFrames"], len(expected))
        self.assertIn("avc1.42E01E", out["configProbes"])

    def test_webcodecs_muxer_factory_path(self):
        """宿主仅注入 muxerFactory 时亦可逐帧编码并调用 addVideoChunk / finalize。"""
        out = node_result(r"""
          var e = makeEnv({ muxer: true, wcbCodecs: ['vp09.00.10.08'] });
          var factoryCalls = [];
          var res = await video.exportVideoWithWebCodecs(smallIR(), {
            muxerFactory: function (w, h, fps) {
              factoryCalls.push([w, h, fps]);
              return e.muxer;
            },
            canvas: e.canvas
          });
          return {
            frames: res.frames, mimeType: res.mimeType, chunks: e.muxer.chunks.length,
            factoryCalls: factoryCalls, finalized: e.log.finalized
          };
        """)
        self.assertEqual(out["frames"], len(expected_times()))
        self.assertEqual(out["chunks"], len(expected_times()))
        self.assertEqual(out["mimeType"], "video/webm;codecs=vp09.00.10.08")
        self.assertEqual(out["factoryCalls"], [[320, 120, 20]])
        self.assertEqual(out["finalized"], 1)

    def test_webcodecs_without_muxer_or_encoder_degrades(self):
        """未注入 muxer 或 VideoEncoder/VideoFrame 不可用时明确降级，blob=null。"""
        for cfg, opts_js in [
            ({"videoEncoder": False}, "{ canvas: e.canvas }"),
            ({"videoFrame": False}, "{ muxer: e.muxer, canvas: e.canvas }"),
            ({"muxer": False, "wcbCodecs": []}, "{ canvas: e.canvas }"),
            ({"muxer": True, "wcbCodecs": []}, "{ muxer: e.muxer, canvas: e.canvas }"),
        ]:
            with self.subTest(cfg=cfg):
                out = node_result(
                    "var e = makeEnv(" + json.dumps(cfg) + ");"
                    "var res = await video.exportVideoWithWebCodecs(smallIR(), " + opts_js + ");"
                    "return { res: res, encoded: e.log.encoded.length, finalized: e.log.finalized };")
                self.assertIsNone(out["res"]["blob"])
                self.assertIsNone(out["res"]["mimeType"])
                self.assertEqual(out["res"]["fallback"], "html")
                self.assertTrue(out["res"]["reason"])
                self.assertEqual(out["encoded"], 0)
                self.assertEqual(out["finalized"], 0)

    def test_build_artifact_excludes_video_bridge(self):
        """video.js 不进入单文件 HTML/SVG 产物（ADR-0006 约束）。"""
        with tempfile.TemporaryDirectory() as d:
            r = subprocess.run(["node", str(BUILD),
                                str(ROOT / "examples" / "m1-hierarchy.json"), d],
                               cwd=str(ROOT), capture_output=True, text=True, encoding="utf-8", errors="replace")
            self.assertEqual(r.returncode, 0, r.stderr)
            html = (Path(d) / "m1-hierarchy.html").read_text(encoding="utf-8")
            svg = (Path(d) / "m1-hierarchy.svg").read_text(encoding="utf-8")
            for marker in ("EvolveVideo", "captureStream", "MediaRecorder", "VideoEncoder"):
                self.assertNotIn(marker, html)
                self.assertNotIn(marker, svg)

    def test_demo_uses_relative_paths_without_external_deps(self):
        """演示页相对路径加载三个脚本与样例 IR，无 CDN / 外部运行时依赖。"""
        text = DEMO.read_text(encoding="utf-8")
        # 契约锁定的相对路径（../../src/... 为复制到 examples/out/ 等下一级目录时的 onerror 兜底）
        for rel in ("../../src/core/render.js", "../../src/exporters/paint.js",
                    "../../src/exporters/video.js", "../m1-hierarchy.json"):
            self.assertIn(rel, text)
        self.assertEqual(re.findall(r"https?://[^\s\"'<>]+", text), [])
        self.assertNotIn("cdn", text.lower())
        # 主脚本 src 全部为相对路径且解析到真实本地源码
        srcs = re.findall(r'<script\s+src=["\']([^"\']+)', text, re.I)
        self.assertEqual(srcs, ["../src/core/render.js", "../src/exporters/paint.js",
                                "../src/exporters/video.js"])
        for s in srcs:
            self.assertTrue((DEMO.parent / s).resolve().is_file(), s)


if __name__ == "__main__":
    unittest.main()
