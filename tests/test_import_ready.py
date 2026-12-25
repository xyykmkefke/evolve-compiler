#!/usr/bin/env python3
"""`verify-decode-ffmpeg.mjs --shape-only` 的容器形态判据（不依赖 FFmpeg，CI 可跑）。

读顶层 box 判「剪辑软件友好」形态：非分片 MP4（无 moof/mfra）且 moov 在 mdat 前。
合成 4 个假容器验它：非分片 MP4 ✓、分片 fMP4 ✗、moov 在 mdat 后 ✗、WebM 不适用、乱字节 unknown。

运行：python -m unittest discover -s tests -v
"""
import json
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "verify-decode-ffmpeg.mjs"


def box(typ: bytes, payload: bytes = b"") -> bytes:
    return struct.pack(">I", 8 + len(payload)) + typ + payload


def ftyp(brand: bytes = b"isom") -> bytes:
    return box(b"ftyp", brand + b"\x00\x00\x02\x00" + b"isomavc1mp41")


def run_shape(data: bytes, extra=None):
    with tempfile.TemporaryDirectory() as d:
        f = Path(d) / "probe.bin"
        f.write_bytes(data)
        cmd = ["node", str(SCRIPT), "--file", str(f), "--shape-only"] + (extra or [])
        r = subprocess.run(cmd, cwd=str(ROOT), capture_output=True, text=True,
                           encoding="utf-8", errors="replace")
        out = None
        try:
            out = json.loads(r.stdout[: r.stdout.index("\n}") + 2]) if "{" in r.stdout else None
        except Exception:
            pass
        return r, out


class ImportReadyShapeTests(unittest.TestCase):
    def test_non_fragmented_mp4_is_import_ready(self):
        r, out = run_shape(ftyp() + box(b"moov", b"\x00" * 16) + box(b"mdat", b"\x00" * 32))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(out["container"]["type"], "mp4")
        self.assertFalse(out["container"]["fragmented"])
        self.assertTrue(out["container"]["moovBeforeMdat"])
        self.assertTrue(out["importReady"])
        self.assertEqual(out["container"]["boxes"], ["ftyp", "moov", "mdat"])

    def test_fragmented_mp4_is_not_import_ready(self):
        data = ftyp() + box(b"moov", b"\x00" * 16) + box(b"moof", b"\x00" * 8) + box(b"mdat", b"\x00" * 32) + box(b"mfra", b"\x00" * 4)
        r, out = run_shape(data)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue(out["container"]["fragmented"])
        self.assertFalse(out["importReady"])

    def test_moov_after_mdat_is_not_import_ready(self):
        r, out = run_shape(ftyp() + box(b"mdat", b"\x00" * 32) + box(b"moov", b"\x00" * 16))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue(out["container"]["moovBeforeMdat"] is False)
        self.assertFalse(out["importReady"])

    def test_webm_and_unknown_containers(self):
        r, out = run_shape(b"\x1a\x45\xdf\xa3" + b"\x00" * 12)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(out["container"]["type"], "webm")
        self.assertFalse(out["importReady"])

        r, out = run_shape(b"not a video at all, just bytes")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(out["container"]["type"], "unknown")

    def test_import_ready_flag_exit_codes(self):
        r, _ = run_shape(ftyp() + box(b"moov", b"\x00" * 16) + box(b"mdat", b"\x00" * 32),
                         ["--import-ready"])
        self.assertEqual(r.returncode, 0, r.stderr)

        frag = ftyp() + box(b"moov", b"\x00" * 16) + box(b"moof", b"\x00" * 8) + box(b"mdat", b"\x00" * 32)
        r, _ = run_shape(frag, ["--import-ready"])
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertIn("--import-ready 未通过", r.stderr)
        self.assertIn("分片", r.stderr)


if __name__ == "__main__":
    unittest.main()