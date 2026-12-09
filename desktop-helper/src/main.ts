/**
 * TubeFlow native messaging host. Chrome starts this process when the extension calls
 * chrome.runtime.connectNative() and closes stdin when the port disconnects; the process then exits,
 * stopping any running jobs (their partial files stay, so they can be resumed).
 */
import { HelperRequestSchema, type ErrorCode, type HelperEvent, type HelperResponse } from '@tubeflow/shared';
import { JobManager } from '../services/jobs.ts';
import { reapOrphans } from '../services/orphans.ts';
import { killAllChildren } from '../utils/exec.ts';
import { log } from '../utils/logger.ts';
import { createHandlers, HandlerError } from './handlers.ts';
import { encodeFrame, FrameDecoder } from './nativeMessaging.ts';

const decoder = new FrameDecoder();

function write(msg: HelperResponse | HelperEvent) {
  let frame: Buffer;
  try {
    frame = encodeFrame(msg);
  } catch (e) {
    if (!('id' in msg)) return log.error('Dropped oversized event', { event: msg.event });
    frame = encodeFrame({ id: msg.id, ok: false, error: { code: 'INTERNAL', message: (e as Error).message } });
  }
  process.stdout.write(frame);
}

function fail(id: string, code: ErrorCode, message: string) {
  write({ id, ok: false, error: { code, message } });
}

const reaped = reapOrphans();
if (reaped.length) log.warn('Terminated processes left by a previous helper', { pids: reaped });

const jobs = new JobManager(write);
const handlers = createHandlers(jobs);

async function handle(raw: string) {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return fail('unknown', 'BAD_REQUEST', 'Message is not valid JSON');
  }
  const id = typeof (json as { id?: unknown })?.id === 'string' ? (json as { id: string }).id.slice(0, 64) : 'unknown';
  const parsed = HelperRequestSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const isSource = issue?.message.includes('supported source');
    log.warn('Rejected request', { id, issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
    return fail(id, isSource ? 'UNSUPPORTED_SOURCE' : 'BAD_REQUEST', issue?.message ?? 'Invalid request');
  }

  const req = parsed.data;
  const started = Date.now();
  try {
    const result = await (handlers[req.type] as (r: typeof req) => Promise<unknown>)(req);
    if (req.type !== 'pathsExist') log.info(`${req.type} ok`, { id, ms: Date.now() - started });
    write({ id, ok: true, result });
  } catch (e) {
    const err = e as Error & { code?: ErrorCode };
    const code: ErrorCode = e instanceof HandlerError ? e.code : (err.code ?? 'INTERNAL');
    log.error(`${req.type} failed`, { id, code, message: err.message });
    fail(id, code, err.message);
  }
}

process.stdin.on('data', (chunk: Buffer) => {
  let messages: string[];
  try {
    messages = decoder.push(chunk);
  } catch (e) {
    log.error('Framing error, exiting', { message: (e as Error).message });
    shutdown(1);
    return;
  }
  for (const m of messages) void handle(m);
});

process.stdin.on('end', () => {
  log.info('Chrome closed the connection', { activeJobs: jobs.active });
  shutdown(0);
});

for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => shutdown(0));

function shutdown(code: number) {
  killAllChildren();
  process.exit(code);
}

log.info('Helper started', { version: __HELPER_VERSION__, origin: process.argv[2] ?? null });
