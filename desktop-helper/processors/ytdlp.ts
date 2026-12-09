import { parseMediaUrl, type ProbeResult } from '@tubeflow/shared';
import { requireBinary as requireBin } from '../services/binaries.ts';
import { lastErrorLine, run } from '../utils/exec.ts';

interface YtFormat {
  vcodec?: string;
  acodec?: string;
  height?: number | null;
  filesize?: number | null;
  filesize_approx?: number | null;
}
interface YtInfo {
  _type?: string;
  id: string;
  title?: string;
  duration?: number | null;
  thumbnail?: string | null;
  thumbnails?: { url: string }[] | null;
  channel?: string | null;
  uploader?: string | null;
  is_live?: boolean | null;
  formats?: YtFormat[];
  entries?: (YtInfo & { url?: string })[];
}

const BASE_ARGS = ['--ignore-config', '--no-warnings', '--no-progress', '--skip-download', '-J'];

/** Read-only metadata probe. Downloads nothing. */
export async function probe(rawUrl: string): Promise<ProbeResult> {
  const parsed = parseMediaUrl(rawUrl);
  if (!parsed.ok) throw Object.assign(new Error('URL is not from a supported source'), { code: 'UNSUPPORTED_SOURCE' });

  const ytdlp = await requireBin('yt-dlp');
  const ffmpeg = await requireBin('ffmpeg');
  const args = [...BASE_ARGS, '--ffmpeg-location', ffmpeg];
  args.push(...(parsed.kind === 'playlist' ? ['--flat-playlist'] : ['--no-playlist']));
  args.push('--', parsed.canonicalUrl);

  const r = await run(ytdlp, args, { timeoutMs: 90_000, maxOutputBytes: 64 * 1024 * 1024 });
  if (r.timedOut) throw Object.assign(new Error('yt-dlp timed out while reading metadata'), { code: 'TIMEOUT' });
  if (r.code !== 0) throw Object.assign(new Error(lastErrorLine(r.stderr)), { code: 'PROCESS_FAILED' });

  const info = JSON.parse(r.stdout) as YtInfo;
  const channel = info.channel ?? info.uploader ?? null;

  if (parsed.kind === 'playlist') {
    return {
      kind: 'playlist',
      id: info.id,
      url: parsed.canonicalUrl,
      title: info.title ?? info.id,
      channel,
      entries: (info.entries ?? [])
        .filter((e) => typeof e?.id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(e.id))
        .map((e) => ({
          id: e.id,
          url: `https://www.youtube.com/watch?v=${e.id}`,
          title: e.title ?? e.id,
          durationSec: e.duration ?? null,
          thumbnail: e.thumbnails?.at(-1)?.url ?? null,
          channel: e.channel ?? e.uploader ?? null,
        })),
    };
  }

  const formats = info.formats ?? [];
  const heights = new Set<number>();
  const sizeEstimates: Record<string, number> = {};
  let hasAudio = false;
  for (const f of formats) {
    const size = f.filesize ?? f.filesize_approx ?? null;
    const isVideo = f.vcodec && f.vcodec !== 'none' && typeof f.height === 'number';
    const isAudioOnly = f.acodec && f.acodec !== 'none' && (!f.vcodec || f.vcodec === 'none');
    if (f.acodec && f.acodec !== 'none') hasAudio = true;
    if (isVideo) {
      heights.add(f.height as number);
      const k = String(f.height);
      if (size && size > (sizeEstimates[k] ?? 0)) sizeEstimates[k] = size;
    } else if (isAudioOnly && size && size > (sizeEstimates.audio ?? 0)) {
      sizeEstimates.audio = size;
    }
  }

  return {
    kind: 'video',
    id: info.id,
    url: parsed.canonicalUrl,
    title: info.title ?? info.id,
    durationSec: info.duration ?? null,
    thumbnail: info.thumbnail ?? info.thumbnails?.at(-1)?.url ?? null,
    channel,
    isLive: Boolean(info.is_live),
    videoHeights: [...heights].sort((a, b) => b - a),
    hasAudio,
    sizeEstimates,
  };
}
