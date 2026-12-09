import { PROTOCOL_VERSION, type HelperRequest, type ResultMap } from '@tubeflow/shared';
import { conversionSelfTest } from '../processors/ffmpeg.ts';
import { probe } from '../processors/ytdlp.ts';
import { checkAll } from '../services/binaries.ts';
import { chooseFolder, openPath } from '../services/desktop.ts';
import type { JobManager } from '../services/jobs.ts';
import { assertOpenable, describeOutputDir, existsMany } from '../services/paths.ts';

export class HandlerError extends Error {
  constructor(
    readonly code: 'PROTOCOL_MISMATCH' | 'BAD_REQUEST',
    message: string,
  ) {
    super(message);
  }
}

export type Handlers = { [K in HelperRequest['type']]: (req: Extract<HelperRequest, { type: K }>) => Promise<ResultMap[K]> };

export function createHandlers(jobs: JobManager): Handlers {
  return {
    async hello(req) {
      if (req.protocolVersion !== PROTOCOL_VERSION) {
        throw new HandlerError(
          'PROTOCOL_MISMATCH',
          `Extension speaks protocol v${req.protocolVersion}, helper speaks v${PROTOCOL_VERSION}. Rebuild both (npm run build) and reload the extension.`,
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
    probe: (req) => probe(req.url),
    startJob: (req) => jobs.start(req),
    pauseJob: async (req) => jobs.pause(req.jobId),
    cancelJob: (req) => jobs.cancel(req.jobId, req.outputDir),
    async openPath(req) {
      await openPath(await assertOpenable(req.path, req.reveal), req.reveal);
      return { opened: true };
    },
    pathsExist: async (req) => ({ exists: await existsMany(req.paths) }),
    chooseFolder: async (req) => ({ path: await chooseFolder(req.current) }),
    resolveOutputDir: (req) => describeOutputDir(req.outputDir),
  };
}
