/**
 * Chrome Native Messaging framing: each message is a 32-bit length in native byte order
 * (little-endian on every platform Chrome supports) followed by that many bytes of UTF-8 JSON.
 */
import { MAX_HOST_MESSAGE_BYTES, MAX_INBOUND_MESSAGE_BYTES } from '@tubeflow/shared';

export class FrameDecoder {
  private buf: Buffer = Buffer.alloc(0);

  /** Feed raw bytes; returns every complete message payload. Throws on an oversized frame. */
  push(chunk: Buffer): string[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out: string[] = [];
    while (this.buf.length >= 4) {
      const len = this.buf.readUInt32LE(0);
      if (len > MAX_INBOUND_MESSAGE_BYTES) throw new Error(`Inbound frame of ${len} bytes exceeds limit`);
      if (this.buf.length < 4 + len) break;
      out.push(this.buf.subarray(4, 4 + len).toString('utf8'));
      this.buf = this.buf.subarray(4 + len);
    }
    return out;
  }
}

export function encodeFrame(message: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  if (body.length > MAX_HOST_MESSAGE_BYTES) {
    throw Object.assign(new Error(`Response of ${body.length} bytes exceeds Chrome's 1 MB native messaging limit`), {
      code: 'INTERNAL',
    });
  }
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  return Buffer.concat([header, body]);
}
