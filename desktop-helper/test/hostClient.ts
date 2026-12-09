/** Spawns the built host and talks to it exactly as Chrome does: length-prefixed JSON over stdio. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));

type Msg = Record<string, any>;

export class HostClient {
  readonly proc: ChildProcessWithoutNullStreams;
  private buf = Buffer.alloc(0);
  private waiters: { match: (m: Msg) => boolean; resolve: (m: Msg) => void }[] = [];
  readonly messages: Msg[] = [];
  readonly events: Msg[] = [];
  private seq = 0;

  constructor(env: Record<string, string> = {}) {
    // Mimic Chrome's minimal launch environment so PATH-dependent bugs surface in tests.
    this.proc = spawn(process.execPath, [MAIN, 'chrome-extension://test/'], {
      env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: process.env.HOME ?? '', ...env },
    });
    this.proc.stdout.on('data', (c: Buffer) => {
      this.buf = Buffer.concat([this.buf, c]);
      while (this.buf.length >= 4) {
        const len = this.buf.readUInt32LE(0);
        if (this.buf.length < 4 + len) break;
        const msg = JSON.parse(this.buf.subarray(4, 4 + len).toString('utf8')) as Msg;
        this.buf = this.buf.subarray(4 + len);
        if ('event' in msg) this.events.push(msg);
        else this.messages.push(msg);
        this.waiters = this.waiters.filter((w) => (w.match(msg) ? (w.resolve(msg), false) : true));
      }
    });
  }

  sendRaw(payload: Buffer) {
    const h = Buffer.alloc(4);
    h.writeUInt32LE(payload.length, 0);
    this.proc.stdin.write(Buffer.concat([h, payload]));
  }

  send(msg: unknown) {
    this.sendRaw(Buffer.from(JSON.stringify(msg), 'utf8'));
  }

  /** Wait for the first message (already received or future) matching `match`. */
  waitFor(match: (m: Msg) => boolean, timeoutMs = 60_000): Promise<Msg> {
    const seen = [...this.messages, ...this.events].find(match);
    if (seen) return Promise.resolve(seen);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`timed out; events: ${JSON.stringify(this.events.slice(-3))}`)), timeoutMs);
      this.waiters.push({ match, resolve: (m) => (clearTimeout(t), resolve(m)) });
    });
  }

  /** Next response without an id we chose (for malformed-request tests). */
  next(): Promise<Msg> {
    const before = this.messages.length;
    return this.waitFor((m) => !('event' in m) && this.messages.indexOf(m) >= before);
  }

  async request(msg: Msg): Promise<Msg> {
    const id = (msg.id as string | undefined) ?? `r${++this.seq}`;
    const p = this.waitFor((m) => m.id === id && !('event' in m) && this.messages.includes(m) && !this.consumed.has(m));
    this.send({ ...msg, id });
    const r = await p;
    this.consumed.add(r);
    return r;
  }
  private consumed = new Set<Msg>();

  jobEvent(jobId: string, event: string, timeoutMs?: number) {
    return this.waitFor((m) => m.event === event && m.jobId === jobId, timeoutMs);
  }

  exited(): Promise<number | null> {
    return new Promise((r) => (this.proc.exitCode !== null ? r(this.proc.exitCode) : this.proc.on('exit', (c) => r(c))));
  }

  close() {
    this.proc.stdin.end();
  }
}
