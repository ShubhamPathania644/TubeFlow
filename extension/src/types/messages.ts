/**
 * Messages between extension pages (popup, dashboard) and the background service worker.
 * The service worker is the only context that talks to the native helper.
 */
import type { HelloResult, HelperError, HelperRequest, ResultMap } from '@tubeflow/shared';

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

export type UiToBackground =
  | { kind: 'helper:getStatus' }
  | { kind: 'helper:connect' }
  | { kind: 'helper:disconnect' }
  | { kind: 'helper:call'; request: CallableRequest };

export type BackgroundToUi = { kind: 'helper:status'; status: HelperStatus };

export type CallResult<K extends keyof ResultMap = keyof ResultMap> =
  | { ok: true; result: ResultMap[K] }
  | { ok: false; error: HelperError | { code: 'HELPER_UNAVAILABLE'; message: string } };
