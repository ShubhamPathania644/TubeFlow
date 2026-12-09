/**
 * Owns the single chrome.runtime.connectNative() port to the desktop helper.
 *
 * - Connects lazily (on first request or explicit connect) — the helper never runs unless used.
 * - Correlates responses to requests by id, with per-request timeouts.
 * - Disconnects after a period of inactivity so the helper process exits.
 * - Classifies Chrome's disconnect errors into actionable problems.
 */
import { HelloResultSchema, HelperEventSchema, HOST_NAME, PROTOCOL_VERSION, HelperResponseSchema, type HelperEvent, type ResultMap } from '@tubeflow/shared';
import type { CallableRequest, CallResult, HelperProblem, HelperStatus } from '../types/messages.ts';

const HELLO_TIMEOUT_MS = 10_000;
const IDLE_DISCONNECT_MS = 5 * 60_000;
const TIMEOUTS: Record<CallableRequest['type'], number> = {
  diagnostics: 60_000,
  probe: 120_000,
  startJob: 30_000,
  pauseJob: 15_000,
  cancelJob: 15_000,
  openPath: 15_000,
  pathsExist: 15_000,
  chooseFolder: 10 * 60_000, // the user is picking a folder
  resolveOutputDir: 15_000,
};

interface Pending {
  resolve: (r: CallResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

export function classifyDisconnect(message: string | undefined): HelperProblem {
  const m = (message ?? '').toLowerCase();
  if (m.includes('not found')) return 'not-installed';
  if (m.includes('forbidden')) return 'forbidden';
  if (m.includes('exited')) return 'exited';
  if (m.includes('communicating')) return 'communication';
  return 'unknown';
}

export class HelperClient {
  private port: chrome.runtime.Port | null = null;
  private pending = new Map<string, Pending>();
  private connecting: Promise<HelperStatus> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private seq = 0;

  status: HelperStatus = { state: 'disconnected', hello: null, problem: null, message: null, updatedAt: Date.now() };

  constructor(
    private readonly onStatus: (s: HelperStatus) => void,
    private readonly onEvent: (e: HelperEvent) => void = () => {},
    /** While true (jobs running), the idle timer never closes the port. */
    private readonly isBusy: () => boolean = () => false,
  ) {}

  private setStatus(patch: Partial<HelperStatus>) {
    this.status = { ...this.status, ...patch, updatedAt: Date.now() };
    this.onStatus(this.status);
  }

  connect(): Promise<HelperStatus> {
    if (this.status.state === 'connected' && this.port) return Promise.resolve(this.status);
    if (this.connecting) return this.connecting;
    this.connecting = this.doConnect().finally(() => (this.connecting = null));
    return this.connecting;
  }

  private async doConnect(): Promise<HelperStatus> {
    this.setStatus({ state: 'connecting', problem: null, message: null });
    let port: chrome.runtime.Port;
    try {
      port = chrome.runtime.connectNative(HOST_NAME);
    } catch (e) {
      this.setStatus({ state: 'error', hello: null, problem: 'unknown', message: (e as Error).message });
      return this.status;
    }
    this.port = port;
    port.onMessage.addListener((msg) => this.onMessage(msg));
    port.onDisconnect.addListener(() => this.onDisconnect(port));

    const res = await this.send({ type: 'hello', protocolVersion: PROTOCOL_VERSION }, HELLO_TIMEOUT_MS);
    if (this.port !== port) return this.status; // disconnected while waiting; onDisconnect already set status
    if (!res.ok) {
      const problem: HelperProblem = res.error.code === 'PROTOCOL_MISMATCH' ? 'protocol' : res.error.code === 'TIMEOUT' ? 'timeout' : 'unknown';
      this.teardown(port);
      this.setStatus({ state: 'error', hello: null, problem, message: res.error.message });
      return this.status;
    }
    const hello = HelloResultSchema.safeParse(res.result);
    if (!hello.success) {
      this.teardown(port);
      this.setStatus({ state: 'error', hello: null, problem: 'protocol', message: 'Helper sent an invalid hello response.' });
      return this.status;
    }
    this.setStatus({ state: 'connected', hello: hello.data, problem: null, message: null });
    this.touch();
    return this.status;
  }

  disconnect() {
    if (this.port) this.teardown(this.port);
    this.setStatus({ state: 'disconnected', hello: null, problem: null, message: null });
  }

  async call<K extends CallableRequest['type']>(request: Extract<CallableRequest, { type: K }>): Promise<CallResult<K>> {
    const s = await this.connect();
    if (s.state !== 'connected') {
      return { ok: false, error: { code: 'HELPER_UNAVAILABLE', message: s.message ?? 'Desktop helper is not connected.' } };
    }
    return (await this.send(request, TIMEOUTS[request.type])) as CallResult<K>;
  }

  private send(request: CallableRequest | { type: 'hello'; protocolVersion: number }, timeoutMs: number): Promise<CallResult> {
    const port = this.port;
    if (!port) return Promise.resolve({ ok: false, error: { code: 'HELPER_UNAVAILABLE', message: 'Not connected.' } });
    const id = `${Date.now().toString(36)}-${++this.seq}`;
    return new Promise<CallResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: { code: 'TIMEOUT', message: `Helper did not answer "${request.type}" within ${timeoutMs / 1000}s.` } });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      try {
        port.postMessage({ id, ...request });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({ ok: false, error: { code: 'HELPER_UNAVAILABLE', message: (e as Error).message } });
      }
      this.touch();
    });
  }

  private onMessage(raw: unknown) {
    if (raw && typeof raw === 'object' && 'event' in raw) {
      const ev = HelperEventSchema.safeParse(raw);
      if (ev.success) this.onEvent(ev.data);
      else console.warn('[TubeFlow] Ignoring malformed helper event', raw);
      this.touch();
      return;
    }
    const parsed = HelperResponseSchema.safeParse(raw);
    if (!parsed.success) {
      console.warn('[TubeFlow] Ignoring malformed helper message', raw);
      return;
    }
    const msg = parsed.data;
    const p = this.pending.get(msg.id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(msg.id);
    p.resolve(msg.ok ? { ok: true, result: msg.result as ResultMap[keyof ResultMap] } : { ok: false, error: msg.error });
    this.touch();
  }

  private onDisconnect(port: chrome.runtime.Port) {
    if (this.port !== port) return;
    const message = chrome.runtime.lastError?.message;
    this.teardown(port, message ?? 'Helper disconnected.');
    // A clean disconnect we initiated never reaches here (teardown clears this.port first).
    this.setStatus({ state: 'error', hello: null, problem: classifyDisconnect(message), message: message ?? 'Helper disconnected.' });
  }

  private teardown(port: chrome.runtime.Port, reason = 'Helper disconnected.') {
    this.port = null;
    if (this.idleTimer) clearTimeout(this.idleTimer);
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, error: { code: 'HELPER_UNAVAILABLE', message: reason } });
      this.pending.delete(id);
    }
    try {
      port.disconnect();
    } catch {
      /* already closed */
    }
  }

  /** Restart the idle timer; with nothing in flight for IDLE_DISCONNECT_MS, close the port so the helper exits. */
  private touch() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.pending.size === 0 && !this.isBusy() && this.port) this.disconnect();
      else this.touch();
    }, IDLE_DISCONNECT_MS);
  }
}
