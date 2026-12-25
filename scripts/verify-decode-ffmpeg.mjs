#!/usr/bin/env node
/* evolve-compiler · 视频产物外部解码器回读核验（FFmpeg 独立解码，仓库零第三方依赖）
 *
 * 用法: node scripts/verify-decode-ffmpeg.mjs --file <video.webm|video.mp4>
 *            [--ffmpeg <ffmpeg(.exe) 路径>] [--expect-frames <N>]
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

if (!file || !fs.existsSync(file)) {
  console.error('用法: node scripts/verify-decode-ffmpeg.mjs --file <video> [--ffmpeg <ffmpeg>] [--expect-frames <N>]');
  process.exit(2);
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
if (problems.length) {
  console.error('外部解码回读失败：' + problems.join('；'));
  process.exit(1);
}
console.log(`✓ 外部解码回读通过（${frames} 帧 / ${decodedSec} s${expectFrames !== null ? ` = 期望 ${expectFrames}` : ''}）`);
process.exit(0);