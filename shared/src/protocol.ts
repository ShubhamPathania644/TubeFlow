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

export const HelperRequestSchema = z.discriminatedUnion('type', [
  z.object({ id: RequestId, type: z.literal('hello'), protocolVersion: z.number().int() }).strict(),
  z.object({ id: RequestId, type: z.literal('diagnostics') }).strict(),
  z
    .object({
      id: RequestId,
      type: z.literal('probe'),
      url: z.string().max(2048).refine(isAllowedSourceUrl, 'URL is not from a supported source'),
    })
    .strict(),
]);
export type HelperRequest = z.infer<typeof HelperRequestSchema>;
export type HelperRequestType = HelperRequest['type'];

export const ErrorCodeSchema = z.enum([
  'BAD_REQUEST',
  'PROTOCOL_MISMATCH',
  'UNSUPPORTED_SOURCE',
  'BINARY_MISSING',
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

export interface ResultMap {
  hello: HelloResult;
  diagnostics: DiagnosticsResult;
  probe: ProbeResult;
}

export type HelperResponse<T = unknown> =
  | { id: string; ok: true; result: T }
  | { id: string; ok: false; error: HelperError };

export const HelperResponseSchema = z.union([
  z.object({ id: z.string(), ok: z.literal(true), result: z.unknown() }),
  z.object({ id: z.string(), ok: z.literal(false), error: HelperErrorSchema }),
]);
