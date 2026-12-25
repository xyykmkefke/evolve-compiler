#!/usr/bin/env node
/* evolve-compiler · 视频产物外部解码器回读核验（FFmpeg 独立解码，仓库零第三方依赖）
 *
 * 用法: node scripts/verify-decode-ffmpeg.mjs --file <video.webm|video.mp4>
 *            [--ffmpeg <ffmpeg(.exe) 路径>] [--expect-frames <N>] [--import-ready]
 *       --import-ready：额外要求容器是「剪辑软件友好」形态——非分片 MP4（无 moof/mfra）且 moov 在 mdat 前。
 *       --shape-only：只读顶层 box 报容器形态，不调 FFmpeg（无 FFmpeg 也能跑；给测试与人工查形态用）。
 *       实测：recordVideo(MediaRecorder) 的 MP4 是 fMP4（1 个 moof）→ 不过；WebCodecs+mediabunny 的是非分片 → 过。
 *
 * 目的：把「可播放」再往外推一格——用独立于浏览器的解码器（FFmpeg / libavcodec）
 *       完整解码落盘的视频：断言退出码 0、解码帧数 > 0，并在给了 --expect-frames 时
 *       与 mediabunny / 浏览器侧回读的帧数比对。
 *       FFmpeg 为外部工具，不入库、不进任何产物；找不到可执行文件时退出码 2（不伪造通过）。
 * 边界：仍不等于「所有播放器 / 老旧剪辑软件」的导入兼容性，只证明 libavcodec 能完整解码。
 *       另：`recordVideo`（MediaRecorder）按真实时间采集，帧间隔会抖（实测 17–67 ms），
 *       FFmpeg 对其重封装会报 9 条「PTS 四舍五入后撞到同一 1/30 槽」的 dts 警告；
 *       解码帧数与时长不受影响。WebCodecs + muxer 路径零警告。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

function opt(name, dflt) {
  const i = process.argv.indexOf(name);
  return i < 0 ? dflt : process.argv[i + 1];
}
const file = opt('--file', null);
const ffmpeg = opt('--ffmpeg', process.env.EVOLVE_FFMPEG || 'ffmpeg');
const expectRaw = opt('--expect-frames', null);
const expectFrames = expectRaw === null ? null : Number(expectRaw);
const wantImportReady = process.argv.includes('--import-ready');

// 容器形态：只看顶层 box（不引第三方库）。MP4 以第 4–8 字节 'ftyp' 起头；WebM 以 EBML 魔数起头。
function containerShape(file) {
  const b = fs.readFileSync(file);
  if (b.length >= 8 && b.slice(4, 8).toString('latin1') === 'ftyp') {
    const boxes = [];
    let i = 0;
    while (i + 8 <= b.length) {
      let sz = b.readUInt32BE(i);
      const typ = b.slice(i + 4, i + 8).toString('latin1');
      if (sz === 1 && i + 16 <= b.length) sz = Number(b.readBigUInt64BE(i + 8));
      if (sz === 0) sz = b.length - i;
      boxes.push(typ);
      if (sz < 8) break;
      i += sz;
    }
    const moov = boxes.indexOf('moov');
    const mdat = boxes.indexOf('mdat');
    const fragmented = boxes.includes('moof') || boxes.includes('mfra');
    return {
      type: 'mp4',
      brand: b.slice(8, 12).toString('latin1').trim(),
      boxes: boxes.slice(0, 12),
      fragmented,
      moovBeforeMdat: moov >= 0 && (mdat < 0 || moov < mdat),
    };
  }
  if (b.length >= 4 && b.readUInt32BE(0) === 0x1a45dfa3) return { type: 'webm' };
  return { type: 'unknown' };
}

if (!file || !fs.existsSync(file)) {
  console.error('用法: node scripts/verify-decode-ffmpeg.mjs --file <video> [--ffmpeg <ffmpeg>] [--expect-frames <N>] [--import-ready]');
  process.exit(2);
}
const container = containerShape(file);
const importReady = container.type === 'mp4' && container.fragmented === false && container.moovBeforeMdat === true;

function importReadyWhy(c) {
  if (c.type !== 'mp4') return `容器是 ${c.type}，不是 MP4`;
  if (c.fragmented) return 'MP4 是分片形态（含 moof/mfra）';
  if (!c.moovBeforeMdat) return 'moov 在 mdat 之后';
  return null;
}

// 只看容器形态：不调 FFmpeg。给了 --import-ready 就按同一判据出 0/1。
if (process.argv.includes('--shape-only')) {
  console.log(JSON.stringify({ file, bytes: fs.statSync(file).size, container, importReady }, null, 2));
  if (wantImportReady && !importReady) {
    console.error(`--import-ready 未通过：${importReadyWhy(container)}`);
    process.exit(1);
  }
  console.log(importReady ? '✓ 剪辑软件友好形态：非分片 MP4 / moov 在前' : '（非剪辑软件友好形态，或不适用）');
  process.exit(0);
}
if (expectFrames !== null && (!Number.isInteger(expectFrames) || expectFrames < 1)) {
  console.error('--expect-frames 须为正整数');
  process.exit(2);
}

const probe = spawnSync(ffmpeg, ['-hide_banner', '-version'], { encoding: 'utf8' });
if (probe.error || probe.status !== 0) {
  console.error(`找不到可用的 FFmpeg（${ffmpeg}）：${probe.error ? probe.error.message : ''}`);
  process.exit(2);
}
const ffVersion = (probe.stdout || '').split(/\r?\n/)[0].trim().replace(/\s+/g, ' ');

// 流信息（只解析，不解码）：`ffmpeg -i <file>` 没有输出文件时退出码非 0，属预期
const infoRes = spawnSync(ffmpeg, ['-hide_banner', '-nostdin', '-i', file], { encoding: 'utf8' });
const infoText = (infoRes.stderr || '') + (infoRes.stdout || '');
const streamLine = (infoText.match(/Stream #0:\d+.*Video: .*/) || [''])[0].trim();
const codec = (streamLine.match(/Video: ([A-Za-z0-9_]+)/) || [])[1] || null;
const size = (streamLine.match(/, (\d{2,5}x\d{2,5})/) || [])[1] || null;

// 完整解码：`-f null -` 只解码不写文件；`-v error` 只报错误，`-stats` 给帧数
const dec = spawnSync(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-stats',
  '-i', file, '-map', '0:v:0', '-f', 'null', '-'], { encoding: 'utf8' });
const decText = ((dec.stderr || '') + (dec.stdout || '')).replace(/\r/g, '\n');
const framesM = [...decText.matchAll(/frame=\s*(\d+)/g)].pop();
const frames = framesM ? Number(framesM[1]) : null;
const timeM = [...decText.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)].pop();
const decodedSec = timeM ? Number(timeM[1]) * 3600 + Number(timeM[2]) * 60 + Number(timeM[3]) : null;

// 警告面（不参与判据，如实报告）：`-v warning` 再解一遍，统计非空行
const warnRes = spawnSync(ffmpeg, ['-hide_banner', '-nostdin', '-v', 'warning',
  '-i', file, '-map', '0:v:0', '-f', 'null', '-'], { encoding: 'utf8' });
const warnLines = (warnRes.stderr || '').replace(/\r/g, '\n').split('\n')
  .map((s) => s.trim()).filter((s) => s && !/^frame=|^size=|^video:/.test(s));

const report = {
  file,
  bytes: fs.statSync(file).size,
  ffmpeg: ffVersion,
  codec,
  resolution: size,
  container,
  importReady,
  decodeExit: dec.status,
  decodedFrames: frames,
  decodedSec,
  warningLines: warnLines.length,
  warningsSample: warnLines.slice(0, 2),
};
console.log(JSON.stringify(report, null, 2));

const problems = [];
if (dec.status !== 0) problems.push(`解码退出码 ${dec.status}`);
if (!frames || frames < 1) problems.push('解码帧数为 0');
if (decodedSec === null || decodedSec <= 0) problems.push('解码时长为 0');
if (expectFrames !== null && frames !== expectFrames) {
  problems.push(`解码帧数 ${frames} 与期望 ${expectFrames} 不一致`);
}
if (wantImportReady && !importReady) {
  problems.push(`--import-ready 未通过：${importReadyWhy(container)}`);
}
if (problems.length) {
  console.error('外部解码回读失败：' + problems.join('；'));
  process.exit(1);
}
console.log(`✓ 外部解码回读通过（${frames} 帧 / ${decodedSec} s${expectFrames !== null ? ` = 期望 ${expectFrames}` : ''}）`
  + (wantImportReady ? '；剪辑软件友好形态：非分片 MP4 / moov 在前' : ''));
process.exit(0);