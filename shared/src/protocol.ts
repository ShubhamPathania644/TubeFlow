/**
 * Extension ⇄ desktop helper protocol (Chrome Native Messaging, JSON frames).
 *
 * Requests carry an `id`; the helper answers each with exactly one Response with the same `id`.
 * Unsolicited helper→extension messages (job progress, added with the download engine) use `event`.
 * Every inbound message is validated with these schemas on the receiving side.
 */
import { z } from 'zod';
import { isAllowedSourceUrl } from './urls.ts';

const RequestId = z.string().min(1).max(64);
const JobId = z.string().regex(/^[0-9a-f-]{36}$/, 'jobId must be a UUID');
const AbsPath = z.string().min(1).max(1024).startsWith('/', 'Path must be absolute');
const AllowedUrl = z.string().max(2048).refine(isAllowedSourceUrl, 'URL is not from a supported source');

export const OutputSettingsSchema = z
  .object({
    type: z.enum(['mp4', 'mp3', 'original']),
    videoQuality: z.enum(['360p', '480p', '720p', '1080p', 'best']),
    audioBitrate: z.union([z.literal(128), z.literal(192), z.literal(256), z.literal(320), z.literal('original')]),
  })
  .strict();

export const HelperRequestSchema = z.discriminatedUnion('type', [
  z.object({ id: RequestId, type: z.literal('hello'), protocolVersion: z.number().int() }).strict(),
  z.object({ id: RequestId, type: z.literal('diagnostics') }).strict(),
  z.object({ id: RequestId, type: z.literal('probe'), url: AllowedUrl }).strict(),
  z
    .object({
      id: RequestId,
      type: z.literal('startJob'),
      jobId: JobId,
      url: AllowedUrl,
      title: z.string().max(500),
      artist: z.string().max(300).nullable(),
      durationSec: z.number().positive().max(7 * 24 * 3600).nullable(),
      output: OutputSettingsSchema,
      outputDir: AbsPath.nullable(),
    })
    .strict(),
  z.object({ id: RequestId, type: z.literal('pauseJob'), jobId: JobId }).strict(),
  z.object({ id: RequestId, type: z.literal('cancelJob'), jobId: JobId, outputDir: AbsPath.nullable() }).strict(),
  z.object({ id: RequestId, type: z.literal('openPath'), path: AbsPath, reveal: z.boolean() }).strict(),
  z.object({ id: RequestId, type: z.literal('pathsExist'), paths: z.array(AbsPath).max(500) }).strict(),
  z.object({ id: RequestId, type: z.literal('chooseFolder'), current: AbsPath.nullable() }).strict(),
  z.object({ id: RequestId, type: z.literal('resolveOutputDir'), outputDir: AbsPath.nullable() }).strict(),
]);
export type HelperRequest = z.infer<typeof HelperRequestSchema>;
export type HelperRequestType = HelperRequest['type'];

export const ErrorCodeSchema = z.enum([
  'BAD_REQUEST',
  'PROTOCOL_MISMATCH',
  'UNSUPPORTED_SOURCE',
  'BINARY_MISSING',
  'BUSY',
  'NOT_FOUND',
  'INVALID_PATH',
  'NOT_PAUSABLE',
  'PROCESS_FAILED',
  'TIMEOUT',
  'INTERNAL',
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

export const HelperErrorSchema = z.object({ code: ErrorCodeSchema, message: z.string() });
export type HelperError = z.infer<typeof HelperErrorSchema>;

export const HelloResultSchema = z.object({
  helperVersion: z.string(),
  protocolVersion: z.number().int(),
  platform: z.string(),
  arch: z.string(),
  nodeVersion: z.string(),
  pid: z.number().int(),
});
export type HelloResult = z.infer<typeof HelloResultSchema>;

export const BinaryStatusSchema = z.object({
  name: z.enum(['yt-dlp', 'ffmpeg', 'ffprobe', 'deno']),
  found: z.boolean(),
  path: z.string().nullable(),
  version: z.string().nullable(),
  required: z.boolean(),
  error: z.string().optional(),
});
export type BinaryStatus = z.infer<typeof BinaryStatusSchema>;

export const ConversionSelfTestSchema = z.object({
  ok: z.boolean(),
  /** Real progress samples parsed from `ffmpeg -progress`, as fractions 0..1. */
  progressSamples: z.array(z.number()),
  outputBytes: z.number().int().nullable(),
  outputCodec: z.string().nullable(),
  outputBitrate: z.number().nullable(),
  durationMs: z.number(),
  error: z.string().optional(),
});
export type ConversionSelfTest = z.infer<typeof ConversionSelfTestSchema>;

export const DiagnosticsResultSchema = z.object({
  binaries: z.array(BinaryStatusSchema),
  conversionSelfTest: ConversionSelfTestSchema,
  ready: z.boolean(),
});
export type DiagnosticsResult = z.infer<typeof DiagnosticsResultSchema>;

export const ProbeEntrySchema = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  durationSec: z.number().nullable(),
  thumbnail: z.string().nullable(),
  channel: z.string().nullable(),
});

export const ProbeResultSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('video'),
    id: z.string(),
    url: z.string(),
    title: z.string(),
    durationSec: z.number().nullable(),
    thumbnail: z.string().nullable(),
    channel: z.string().nullable(),
    isLive: z.boolean(),
    /** Distinct video heights actually offered by the source, descending. */
    videoHeights: z.array(z.number().int()),
    hasAudio: z.boolean(),
    /** Best-effort size estimates in bytes, keyed by height ('audio' for audio-only), when the source reports them. */
    sizeEstimates: z.record(z.string(), z.number()),
    /** The streams picked at best quality (what "Original" saves), as the source reports them. */
    source: z.object({
      video: z.object({ width: z.number().nullable(), height: z.number().nullable(), codec: z.string().nullable(), fps: z.number().nullable() }).nullable(),
      audio: z.object({ codec: z.string().nullable(), kbps: z.number().nullable(), sampleRate: z.number().nullable() }).nullable(),
    }),
  }),
  z.object({
    kind: z.literal('playlist'),
    id: z.string(),
    url: z.string(),
    title: z.string(),
    channel: z.string().nullable(),
    entries: z.array(ProbeEntrySchema),
  }),
]);
export type ProbeResult = z.infer<typeof ProbeResultSchema>;

export interface OutputDirInfo {
  path: string;
  isDefault: boolean;
  exists: boolean;
  writable: boolean;
}

export interface ResultMap {
  hello: HelloResult;
  diagnostics: DiagnosticsResult;
  probe: ProbeResult;
  startJob: { accepted: true; resumed: boolean };
  pauseJob: { pausing: true };
  cancelJob: { canceled: true; wasRunning: boolean };
  openPath: { opened: true };
  pathsExist: { exists: Record<string, boolean> };
  chooseFolder: { path: string | null };
  resolveOutputDir: OutputDirInfo;
}

// ── Events: unsolicited helper → extension messages about running jobs ─────

export const JobPhaseSchema = z.enum(['downloading', 'merging', 'converting']);
export type JobPhase = z.infer<typeof JobPhaseSchema>;

const num = z.number().finite().nullable();

export const HelperEventSchema = z.discriminatedUnion('event', [
  z.object({
    event: z.literal('jobProgress'),
    jobId: z.string(),
    phase: JobPhaseSchema,
    /** 0..1 from real byte counts / ffmpeg time; null when the source doesn't report a total. */
    progress: num,
    bytesDone: num,
    bytesTotal: num,
    speed: num, // bytes/s
    eta: num, // seconds
  }),
  z.object({ event: z.literal('jobDone'), jobId: z.string(), path: z.string(), fileName: z.string(), sizeBytes: z.number() }),
  z.object({ event: z.literal('jobFailed'), jobId: z.string(), code: ErrorCodeSchema, message: z.string() }),
  z.object({ event: z.literal('jobPaused'), jobId: z.string() }),
  z.object({ event: z.literal('jobCanceled'), jobId: z.string() }),
]);
export type HelperEvent = z.infer<typeof HelperEventSchema>;

export type HelperResponse<T = unknown> =
  | { id: string; ok: true; result: T }
  | { id: string; ok: false; error: HelperError };

export const HelperResponseSchema = z.union([
  z.object({ id: z.string(), ok: z.literal(true), result: z.unknown() }),
  z.object({ id: z.string(), ok: z.literal(false), error: HelperErrorSchema }),
]);
