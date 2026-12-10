/**
 * Output settings and the rules for which options a given media item supports.
 * Shared so the extension (UI, validation) and the helper (job execution) agree exactly.
 */

export type OutputType = 'mp4' | 'mp3' | 'original';
export type VideoQuality = '360p' | '480p' | '720p' | '1080p' | 'best';
export type AudioBitrate = 128 | 192 | 256 | 320;
/** 'original' = the source audio stream saved as-is (no re-encoding), e.g. Opus → .opus, AAC → .m4a. */
export type AudioQuality = AudioBitrate | 'original';

export interface OutputSettings {
  /** 'mp3' is the "Audio" format; with audioBitrate 'original' it keeps the source codec instead of MP3. */
  type: OutputType;
  videoQuality: VideoQuality;
  audioBitrate: AudioQuality;
}

/** The streams yt-dlp would pick at best quality, as reported by the source. Any field may be unknown. */
export interface SourceInfo {
  video: { width: number | null; height: number | null; codec: string | null; fps: number | null } | null;
  audio: { codec: string | null; kbps: number | null; sampleRate: number | null } | null;
}

export const OUTPUT_TYPES: { value: OutputType; label: string; hint: string }[] = [
  { value: 'mp4', label: 'Video', hint: 'MP4 (H.264/AAC where available)' },
  { value: 'mp3', label: 'Audio', hint: 'Audio only' },
  { value: 'original', label: 'Original', hint: 'Source video and audio, no re-encoding (usually WebM)' },
];

export const VIDEO_TIERS: { value: Exclude<VideoQuality, 'best'>; height: number }[] = [
  { value: '360p', height: 360 },
  { value: '480p', height: 480 },
  { value: '720p', height: 720 },
  { value: '1080p', height: 1080 },
];

export const AUDIO_BITRATES: AudioBitrate[] = [128, 192, 256, 320];
export const AUDIO_QUALITIES: AudioQuality[] = [...AUDIO_BITRATES, 'original'];
export const isOriginalAudio = (o: Pick<OutputSettings, 'type' | 'audioBitrate'>) => o.type === 'mp3' && o.audioBitrate === 'original';

export const DEFAULT_OUTPUT: OutputSettings = { type: 'mp4', videoQuality: '1080p', audioBitrate: 192 };

/** What we know about a media item's available streams. `null` heights = not probed yet. */
export interface StreamInfo {
  videoHeights: number[] | null;
  hasAudio: boolean | null;
  isLive?: boolean;
}

/**
 * The output types this media supports. Unknown streams (not probed) allow everything;
 * a probed item without video cannot produce video, one without audio cannot produce MP3.
 */
export function supportedTypes(info: StreamInfo): OutputType[] {
  if (info.videoHeights === null) return ['mp4', 'mp3', 'original'];
  const hasVideo = info.videoHeights.length > 0;
  return OUTPUT_TYPES.map((t) => t.value).filter((t) => (t === 'mp3' ? info.hasAudio !== false : t === 'mp4' ? hasVideo : true));
}

/**
 * Quality tiers this media can actually deliver: a tier is offered when the source has a stream at
 * least that tall. 'best' (original/highest quality) is always offered when there is video.
 * Unknown streams offer every tier; the helper then picks the best stream ≤ the requested tier.
 */
export function supportedQualities(info: StreamInfo): VideoQuality[] {
  if (info.videoHeights === null) return [...VIDEO_TIERS.map((t) => t.value), 'best'];
  const max = Math.max(0, ...info.videoHeights);
  if (max === 0) return [];
  return [...VIDEO_TIERS.filter((t) => max >= t.height).map((t) => t.value), 'best'];
}

/** Clamp requested settings to what the media supports (e.g. 1080p on a 720p video → best). */
export function normalizeOutput(requested: OutputSettings, info: StreamInfo): OutputSettings {
  const types = supportedTypes(info);
  const type = types.includes(requested.type) ? requested.type : (types[0] ?? requested.type);
  const qualities = supportedQualities(info);
  let videoQuality = requested.videoQuality;
  if (qualities.length && !qualities.includes(videoQuality)) {
    // highest supported fixed tier below the requested one, else 'best'
    const wanted = VIDEO_TIERS.find((t) => t.value === videoQuality)?.height ?? Infinity;
    const lower = VIDEO_TIERS.filter((t) => t.height <= wanted && qualities.includes(t.value)).at(-1);
    videoQuality = lower?.value ?? 'best';
  }
  return { type, videoQuality, audioBitrate: requested.audioBitrate };
}

/** Height that a quality choice resolves to for this media, or null if unknown. */
export function resolvedHeight(quality: VideoQuality, info: StreamInfo): number | null {
  if (!info.videoHeights?.length) return null;
  const max = Math.max(...info.videoHeights);
  if (quality === 'best') return max;
  const tier = VIDEO_TIERS.find((t) => t.value === quality)!.height;
  return info.videoHeights.filter((h) => h <= tier).sort((a, b) => b - a)[0] ?? null;
}

/**
 * Size estimate in bytes, or null when the source didn't report enough to estimate honestly.
 * MP3 size is computed from duration × bitrate (CBR); video uses the sizes yt-dlp reported.
 */
export function estimateSize(
  output: OutputSettings,
  info: StreamInfo & { durationSec: number | null; sizeEstimates?: Record<string, number> | null },
): number | null {
  if (output.type === 'mp3') {
    if (output.audioBitrate === 'original') return info.sizeEstimates?.audio ?? null;
    return info.durationSec ? Math.round((info.durationSec * output.audioBitrate * 1000) / 8) : null;
  }
  const h = resolvedHeight(output.videoQuality, info);
  const video = h !== null ? info.sizeEstimates?.[String(h)] : undefined;
  if (!video) return null;
  return video + (info.sizeEstimates?.audio ?? 0);
}

export function describeOutput(o: OutputSettings, source?: SourceInfo | null): string {
  if (o.type === 'mp3') {
    if (o.audioBitrate !== 'original') return `MP3 · ${o.audioBitrate} kbps`;
    const c = codecName(source?.audio?.codec);
    return c ? `Original audio · ${c}` : 'Original audio';
  }
  const q = o.videoQuality === 'best' ? 'Best' : o.videoQuality;
  return `${o.type === 'mp4' ? 'MP4' : 'Original'} · ${q}`;
}

/** One entry of a combined format + quality menu. `key` round-trips through outputKey/parseOutputKey. */
export interface OutputChoice {
  key: string;
  label: string;
}
export interface OutputChoiceGroup {
  label: string;
  choices: OutputChoice[];
}

/** Menu key for the parts of an output that matter for its type (mp4:720p, mp3:320, mp3:original, original:best). */
export function outputKey(o: OutputSettings): string {
  return o.type === 'mp3' ? `mp3:${o.audioBitrate}` : `${o.type}:${o.videoQuality}`;
}

/** The settings a menu key stands for, or null for an unknown key. */
export function parseOutputKey(key: string): Partial<OutputSettings> | null {
  const [type, value] = key.split(':') as [string, string | undefined];
  if (type === 'mp3') {
    if (value === 'original') return { type: 'mp3', audioBitrate: 'original' };
    const kbps = Number(value);
    return (AUDIO_BITRATES as number[]).includes(kbps) ? { type: 'mp3', audioBitrate: kbps as AudioBitrate } : null;
  }
  if ((type === 'mp4' || type === 'original') && [...VIDEO_TIERS.map((t) => t.value), 'best'].includes(value as VideoQuality)) {
    return { type, videoQuality: value as VideoQuality };
  }
  return null;
}

/**
 * Format + quality choices for a menu. With `info`, only what that media offers is listed; "Best" shows the
 * real height when known (MP4 is capped at 1080p, where YouTube stops offering H.264).
 * `current` is always included so a menu can display it.
 */
export function outputChoices(info?: StreamInfo | null, current?: OutputSettings | null): OutputChoiceGroup[] {
  const types = info ? supportedTypes(info) : OUTPUT_TYPES.map((t) => t.value);
  const qualities = info ? supportedQualities(info) : [...VIDEO_TIERS.map((t) => t.value), 'best' as const];
  const maxH = info?.videoHeights?.length ? Math.max(...info.videoHeights) : null;
  const best = (cap: number) => (maxH ? `Best (${Math.min(maxH, cap)}p)` : 'Best available');
  const groups: OutputChoiceGroup[] = [];
  if (types.includes('mp4') && qualities.length) {
    groups.push({
      label: 'Video (MP4)',
      choices: qualities.map((q) => ({ key: `mp4:${q}`, label: `MP4 · ${q === 'best' ? best(1080) : q}` })),
    });
  }
  if (types.includes('mp3')) {
    groups.push({
      label: 'Audio',
      choices: [
        ...AUDIO_BITRATES.map((b) => ({ key: `mp3:${b}`, label: `MP3 · ${b} kbps` })),
        { key: 'mp3:original', label: 'Original audio (no re-encoding)' },
      ],
    });
  }
  if (types.includes('original')) {
    const choices = [{ key: 'original:best', label: `Original · ${best(Infinity)}` }];
    if (current?.type === 'original' && current.videoQuality !== 'best') {
      choices.push({ key: outputKey(current), label: `Original · up to ${current.videoQuality}` });
    }
    groups.push({ label: 'Original (source, no re-encoding)', choices });
  }
  return groups;
}

const CODEC_NAMES: [RegExp, string][] = [
  [/^avc1|^h264/i, 'H.264'],
  [/^vp0?9/i, 'VP9'],
  [/^av01/i, 'AV1'],
  [/^hev1|^hvc1|^h265/i, 'HEVC'],
  [/^opus/i, 'Opus'],
  [/^mp4a|^aac/i, 'AAC'],
  [/^vorbis/i, 'Vorbis'],
  [/^mp3/i, 'MP3'],
];
/** Friendly codec name from a yt-dlp codec string ("avc1.640028" → "H.264"). */
export function codecName(codec: string | null | undefined): string | null {
  if (!codec || codec === 'none') return null;
  return CODEC_NAMES.find(([re]) => re.test(codec))?.[1] ?? codec.split('.')[0]!;
}

/** "3840×2160 (4K) · VP9 · 60 fps" */
export function describeSourceVideo(v: SourceInfo['video']): string | null {
  if (!v) return null;
  const size = v.width && v.height ? `${v.width}×${v.height}` : v.height ? `${v.height}p` : null;
  const k = v.width && v.width >= 3800 ? ' (4K)' : v.width && v.width >= 2500 ? ' (1440p)' : '';
  const parts = [size ? size + k : null, codecName(v.codec), v.fps && v.fps > 30 ? `${Math.round(v.fps)} fps` : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** "Opus · 137 kbps · 48 kHz" */
export function describeSourceAudio(a: SourceInfo['audio']): string | null {
  if (!a) return null;
  const parts = [codecName(a.codec), a.kbps ? `${Math.round(a.kbps)} kbps` : null, a.sampleRate ? `${+(a.sampleRate / 1000).toFixed(1)} kHz` : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}
