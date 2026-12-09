/**
 * Output settings and the rules for which options a given media item supports.
 * Shared so the extension (UI, validation) and the helper (job execution) agree exactly.
 */

export type OutputType = 'mp4' | 'mp3' | 'original';
export type VideoQuality = '360p' | '480p' | '720p' | '1080p' | 'best';
export type AudioBitrate = 128 | 192 | 256 | 320;

export interface OutputSettings {
  type: OutputType;
  videoQuality: VideoQuality;
  audioBitrate: AudioBitrate;
}

export const OUTPUT_TYPES: { value: OutputType; label: string; hint: string }[] = [
  { value: 'mp4', label: 'Video', hint: 'MP4 (H.264/AAC where available)' },
  { value: 'mp3', label: 'Audio', hint: 'MP3, converted with FFmpeg' },
  { value: 'original', label: 'Original', hint: 'Source format, no re-encoding' },
];

export const VIDEO_TIERS: { value: Exclude<VideoQuality, 'best'>; height: number }[] = [
  { value: '360p', height: 360 },
  { value: '480p', height: 480 },
  { value: '720p', height: 720 },
  { value: '1080p', height: 1080 },
];

export const AUDIO_BITRATES: AudioBitrate[] = [128, 192, 256, 320];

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
  if (output.type === 'mp3') return info.durationSec ? Math.round((info.durationSec * output.audioBitrate * 1000) / 8) : null;
  const h = resolvedHeight(output.videoQuality, info);
  const video = h !== null ? info.sizeEstimates?.[String(h)] : undefined;
  if (!video) return null;
  return video + (info.sizeEstimates?.audio ?? 0);
}

export function describeOutput(o: OutputSettings): string {
  if (o.type === 'mp3') return `MP3 · ${o.audioBitrate} kbps`;
  const q = o.videoQuality === 'best' ? 'Best' : o.videoQuality;
  return `${o.type === 'mp4' ? 'MP4' : 'Original'} · ${q}`;
}
