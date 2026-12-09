/**
 * Messages between extension pages (popup, dashboard) and the background service worker.
 * The service worker is the only writer of persisted state and the only context that talks to the helper.
 */
import type { HelloResult, HelperError, HelperRequest, OutputSettings, ResultMap } from '@tubeflow/shared';
import type { Settings } from './models.ts';

export type HelperConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';

/** Classified reasons the helper is unavailable, each with its own user-facing guidance. */
export type HelperProblem = 'not-installed' | 'forbidden' | 'exited' | 'protocol' | 'communication' | 'timeout' | 'unknown';

export interface HelperStatus {
  state: HelperConnectionState;
  hello: HelloResult | null;
  problem: HelperProblem | null;
  message: string | null;
  updatedAt: number;
}

export type RequestWithoutId = HelperRequest extends infer R ? (R extends HelperRequest ? Omit<R, 'id'> : never) : never;
export type CallableRequest = Exclude<RequestWithoutId, { type: 'hello' }>;

export type CallResult<K extends keyof ResultMap = keyof ResultMap> =
  | { ok: true; result: ResultMap[K] }
  | { ok: false; error: HelperError | { code: 'HELPER_UNAVAILABLE'; message: string } };

export interface PlaylistEntryInput {
  videoId: string;
  title: string;
  durationSec: number | null;
  channel: string | null;
}

export interface AddResult {
  added: string[]; // item ids
  duplicates: string[]; // video ids already in the queue
  invalid: string[]; // inputs that aren't supported video URLs
}

export type UiRequest =
  | { kind: 'helper:getStatus' }
  | { kind: 'helper:connect' }
  | { kind: 'helper:disconnect' }
  | { kind: 'helper:call'; request: CallableRequest }
  | { kind: 'queue:addUrls'; urls: string[]; output?: OutputSettings }
  | { kind: 'queue:addPlaylist'; playlist: { id: string; title: string; url: string }; entries: PlaylistEntryInput[]; output: OutputSettings }
  | { kind: 'queue:remove'; ids: string[] }
  | { kind: 'queue:setOutput'; ids: string[]; output: Partial<OutputSettings> }
  | { kind: 'queue:retry'; ids: string[] }
  | { kind: 'queue:clearFinished' }
  | { kind: 'jobs:start'; ids: string[] }
  | { kind: 'jobs:pause'; ids: string[] }
  | { kind: 'jobs:cancel'; ids: string[] }
  | { kind: 'jobs:retryUrl'; url: string }
  | { kind: 'batch:remove'; id: string; removeItems: boolean }
  | { kind: 'settings:update'; patch: Partial<Settings> }
  | { kind: 'history:clear' }
  | { kind: 'history:remove'; ids: string[] };

export interface UiResponses {
  'helper:getStatus': HelperStatus;
  'helper:connect': HelperStatus;
  'helper:disconnect': HelperStatus;
  'helper:call': CallResult;
  'queue:addUrls': AddResult;
  'queue:addPlaylist': AddResult;
  'queue:remove': { removed: number };
  'queue:setOutput': { updated: number };
  'queue:retry': { retried: number };
  'queue:clearFinished': { removed: number };
  'jobs:start': { queued: number };
  'jobs:pause': { paused: number; errors: string[] };
  'jobs:cancel': { canceled: number };
  'jobs:retryUrl': { queued: boolean; added: boolean };
  'batch:remove': { removed: number };
  'settings:update': Settings;
  'history:clear': { removed: number };
  'history:remove': { removed: number };
}

/** Uniform envelope so pages can tell a handler error from a result. */
export type Envelope<T> = { ok: true; value: T } | { ok: false; error: string };

export type BackgroundEvent = { kind: 'helper:status'; status: HelperStatus };
