import { PROTOCOL_VERSION, type HelperRequest, type ResultMap } from '@tubeflow/shared';
import { conversionSelfTest } from '../processors/ffmpeg.ts';
import { probe } from '../processors/ytdlp.ts';
import { checkAll } from '../services/binaries.ts';

export class HandlerError extends Error {
  constructor(
    readonly code: 'PROTOCOL_MISMATCH' | 'BAD_REQUEST',
    message: string,
  ) {
    super(message);
  }
}

type Handlers = { [K in HelperRequest['type']]: (req: Extract<HelperRequest, { type: K }>) => Promise<ResultMap[K]> };

export const handlers: Handlers = {
  async hello(req) {
    if (req.protocolVersion !== PROTOCOL_VERSION) {
      throw new HandlerError(
        'PROTOCOL_MISMATCH',
        `Extension speaks protocol v${req.protocolVersion}, helper speaks v${PROTOCOL_VERSION}. Update the older component.`,
      );
    }
    return {
      helperVersion: __HELPER_VERSION__,
      protocolVersion: PROTOCOL_VERSION,
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.versions.node,
      pid: process.pid,
    };
  },

  async diagnostics() {
    const [binaries, selfTest] = await Promise.all([checkAll(), conversionSelfTest()]);
    const ready = binaries.every((b) => !b.required || (b.found && b.version)) && selfTest.ok;
    return { binaries, conversionSelfTest: selfTest, ready };
  },

  async probe(req) {
    return probe(req.url);
  },
};
