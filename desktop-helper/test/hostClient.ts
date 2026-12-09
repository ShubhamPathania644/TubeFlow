/** Spawns the built host and talks to it exactly as Chrome does: length-prefixed JSON over stdio. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const MAIN = fileURLToPath(new URL('../dist/main.js', import.meta.url));

export class HostClient {
  readonly proc: ChildProcessWithoutNullStreams;
  private buf = Buffer.alloc(0);
  private waiters: ((m: any) => void)[] = [];
  private queue: any[] = [];

  constructor() {
    // Mimic Chrome's minimal launch environment so PATH-dependent bugs surface in tests.
    this.proc = spawn(process.execPath, [MAIN, 'chrome-extension://test/'], {
      env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: process.env.HOME ?? '' },
    });
    this.proc.stdout.on('data', (c: Buffer) => {
      this.buf = Buffer.concat([this.buf, c]);
      while (this.buf.length >= 4) {
        const len = this.buf.readUInt32LE(0);
        if (this.buf.length < 4 + len) break;
        const msg = JSON.parse(this.buf.subarray(4, 4 + len).toString('utf8'));
        this.buf = this.buf.subarray(4 + len);
        const w = this.waiters.shift();
        w ? w(msg) : this.queue.push(msg);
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

  next(): Promise<any> {
    const q = this.queue.shift();
    return q ? Promise.resolve(q) : new Promise((r) => this.waiters.push(r));
  }

  async request(msg: unknown) {
    this.send(msg);
    return this.next();
  }

  exited(): Promise<number | null> {
    return new Promise((r) => (this.proc.exitCode !== null ? r(this.proc.exitCode) : this.proc.on('exit', (c) => r(c))));
  }

  close() {
    this.proc.stdin.end();
  }
}
