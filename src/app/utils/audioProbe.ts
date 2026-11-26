import { execFile } from 'child_process';
import { open } from 'fs/promises';
import config from '../config';

export type AudioType = 'm4a' | 'mp3' | 'aac';

export const AUDIO_CONTENT_TYPES: Record<AudioType, string> = {
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  aac: 'audio/aac',
};

// ffprobe's format_name for each accepted container.
const FORMAT_NAMES: Record<AudioType, (name: string) => boolean> = {
  m4a: (n) => n.split(',').includes('mp4') || n.split(',').includes('m4a'),
  mp3: (n) => n === 'mp3',
  aac: (n) => n === 'aac',
};

// Audio codecs allowed in each container.
const CODECS: Record<AudioType, string[]> = {
  m4a: ['aac', 'alac'],
  mp3: ['mp3'],
  aac: ['aac'],
};

// The container from the first bytes (the client's file name and mimetype
// are not trusted). MP3 frame sync has layer bits 01 (Layer III); ADTS AAC
// has layer bits 00.
export const detectAudioType = (head: Buffer): AudioType | null => {
  if (head.length >= 12 && head.toString('latin1', 4, 8) === 'ftyp') return 'm4a';
  if (head.length >= 3 && head.toString('latin1', 0, 3) === 'ID3') return 'mp3';
  if (head.length >= 2 && head[0] === 0xff) {
    if ((head[1] & 0xf6) === 0xf0) return 'aac';
    if ((head[1] & 0xe0) === 0xe0 && (head[1] & 0x06) === 0x02) return 'mp3';
  }
  return null;
};

export const readFileHead = async (filePath: string, bytes = 16) => {
  const handle = await open(filePath, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
};

const ffprobePath = (): string => {
  if (config.ffprobe_path) return config.ffprobe_path;
  try {
    // Dev dependency: present for local dev and tests, not in the image.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require('ffprobe-static') as { path: string }).path;
  } catch {
    throw new Error('No ffprobe available: set FFPROBE_PATH');
  }
};

interface FfprobeOutput {
  format?: { format_name?: string; duration?: string; bit_rate?: string };
  streams?: { codec_type?: string; codec_name?: string; bit_rate?: string; duration?: string }[];
}

const runFfprobe = (filePath: string) =>
  new Promise<FfprobeOutput>((resolve, reject) => {
    execFile(
      ffprobePath(),
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { timeout: 30_000, maxBuffer: 1024 * 1024, windowsHide: true },
      (err, stdout) => {
        if (err) return reject(err);
        try {
          resolve(JSON.parse(stdout) as FfprobeOutput);
        } catch (parseErr) {
          reject(parseErr);
        }
      },
    );
  });

export interface AudioInfo {
  type: AudioType;
  contentType: string;
  codec: string; // display form, e.g. "AAC"
  durationSeconds: number;
  bitrateKbps: number | null;
}

export class InvalidAudioError extends Error {}

// Reads duration, codec and bitrate from the file itself. Throws
// InvalidAudioError when the bytes aren't m4a/mp3/aac audio that ffprobe
// can read, or the container doesn't match the magic bytes.
export const probeAudio = async (filePath: string): Promise<AudioInfo> => {
  const type = detectAudioType(await readFileHead(filePath));
  if (!type) throw new InvalidAudioError('The audio must be an M4A, MP3 or AAC file');

  let out: FfprobeOutput;
  try {
    out = await runFfprobe(filePath);
  } catch {
    throw new InvalidAudioError('The audio file could not be read');
  }

  const formatName = out.format?.format_name ?? '';
  const stream = out.streams?.find((s) => s.codec_type === 'audio');
  if (!FORMAT_NAMES[type](formatName) || !stream?.codec_name || !CODECS[type].includes(stream.codec_name)) {
    throw new InvalidAudioError('The audio must be an M4A, MP3 or AAC file');
  }

  const duration = Number(out.format?.duration ?? stream.duration);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new InvalidAudioError('The audio file has no playable duration');
  }

  const bitRate = Number(stream.bit_rate ?? out.format?.bit_rate);
  return {
    type,
    contentType: AUDIO_CONTENT_TYPES[type],
    codec: stream.codec_name.toUpperCase(),
    durationSeconds: Math.round(duration),
    bitrateKbps: Number.isFinite(bitRate) && bitRate > 0 ? Math.round(bitRate / 1000) : null,
  };
};
