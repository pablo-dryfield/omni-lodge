import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { open } from 'node:fs/promises';
import { path as ffmpeg } from '@seankit/ffmpeg';
import { path as ffprobe } from '@seankit/ffprobe';
import HttpError from '../errors/HttpError.js';
import type { VideoFiles } from './storefrontVideoStorage.js';

const run = promisify(execFile);
const inputOptions = [
  '-v', 'error', '-max_alloc', '134217728', '-protocol_whitelist', 'file',
  '-f', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0',
];
// The encoder needs only platform bootstrap variables. Never inherit server secrets.
const childOptions = {
  windowsHide: true,
  env: process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {},
  maxBuffer: 128 * 1024,
  killSignal: 'SIGKILL' as const,
};

export function requireVideoTools() {
  if (!ffmpeg || !ffprobe) throw new HttpError(503, 'Product video tools are unavailable on this host.');
  return { ffmpeg, ffprobe };
}

type Stream = {
  codec_type?: string; codec_name?: string; codec_tag_string?: string;
  width?: number; height?: number; pix_fmt?: string; nb_frames?: string;
};

function invalidMedia(): never {
  throw new HttpError(400, 'Choose an MP4 up to 5 minutes with H.264 video and optional AAC audio.');
}

async function probe(path: string): Promise<number> {
  const { ffprobe } = requireVideoTools();
  const header = Buffer.alloc(12);
  const handle = await open(path, 'r');
  try {
    await handle.read(header, 0, header.length, 0);
  } finally {
    await handle.close();
  }
  if (header.toString('latin1', 4, 8) !== 'ftyp' ||
    !/^(?:isom|iso[2-9]|mp4[12]|avc1|M4V )$/.test(header.toString('latin1', 8))) invalidMedia();
  const { stdout } = await run(ffprobe, [
    ...inputOptions, '-show_entries',
    'format=duration:stream=codec_type,codec_name,codec_tag_string,pix_fmt,width,height,nb_frames',
    '-of', 'json', path,
  ], { ...childOptions, timeout: 30000 }).catch(invalidMedia);
  const report: { streams?: Stream[]; format?: { duration?: string } } = JSON.parse(stdout);
  const streams = report.streams ?? [];
  const video = streams.filter(s => s.codec_type === 'video');
  const audio = streams.filter(s => s.codec_type === 'audio');
  // The KTK camera export contains a separate timecode track. It isn't a second video.
  const timecode = streams.filter(s => s.codec_type === 'data' && s.codec_tag_string === 'tmcd');
  const durationMs = Math.round(Number(report.format?.duration) * 1000);
  const width = Number(video[0]?.width);
  const height = Number(video[0]?.height);
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0 || durationMs > 300000 ||
      video.length !== 1 || video[0].codec_name !== 'h264' || video[0].pix_fmt !== 'yuv420p' ||
      !(width >= 2 && height >= 2 && width <= 4096 && height <= 4096 && width * height <= 4096 * 2160) ||
      !(Number(video[0].nb_frames) > 0 && Number(video[0].nb_frames) <= 18000) ||
      audio.length > 1 || audio.some(s => s.codec_name !== 'aac') || timecode.length > 1 ||
      video.length + audio.length + timecode.length !== streams.length) invalidMedia();
  return durationMs;
}

export async function makeVideoFiles(directory: string): Promise<VideoFiles> {
  const { ffmpeg } = requireVideoTools();
  const original = join(directory, 'original.mp4');
  const durationMs = await probe(original);
  const files = { original, durationMs, '540': join(directory, '540.mp4'), '720': join(directory, '720.mp4') };
  for (const [quality, longSide, rate] of [['540', 960, 1600], ['720', 1280, 3200]] as const) {
    const scale = "scale=w='min(iw,if(gt(iw,ih)," + longSide + ',' + quality +
      "))':h='min(ih,if(gt(iw,ih)," + quality + ',' + longSide +
      "))':force_original_aspect_ratio=decrease:force_divisible_by=2";
    await run(ffmpeg, [
      '-nostdin', '-n', '-xerror', '-filter_threads', '1', '-threads', '1', ...inputOptions, '-i', original,
      '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-map_chapters', '-1',
      '-vf', scale, '-t', '301', '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast',
      '-pix_fmt', 'yuv420p', '-crf', '22', '-maxrate', rate + 'k', '-bufsize', (2 * rate) + 'k',
      '-c:a', 'aac', '-ac', '2', '-b:a', '128k', '-movflags', '+faststart', files[quality],
    ], { ...childOptions, timeout: 600000 });
    const outputMs = await probe(files[quality]);
    if (Math.abs(outputMs - durationMs) > 500) invalidMedia();
  }
  return files;
}
