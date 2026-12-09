/**
 * Logging for the native host. stdout is reserved for the Native Messaging channel,
 * so logs go to stderr (Chrome surfaces it with --enable-logging) and to a rotating-free log file.
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const LOG_DIR =
  process.platform === 'darwin' ? join(homedir(), 'Library', 'Logs', 'TubeFlow') : join(homedir(), '.local', 'state', 'tubeflow');
export const LOG_FILE = join(LOG_DIR, 'helper.log');

let fileOk = true;
try {
  mkdirSync(LOG_DIR, { recursive: true });
} catch {
  fileOk = false;
}

function write(level: string, msg: string, extra?: unknown) {
  const line = `${new Date().toISOString()} [${process.pid}] ${level} ${msg}${extra === undefined ? '' : ' ' + safeJson(extra)}\n`;
  process.stderr.write(line);
  if (fileOk) {
    try {
      appendFileSync(LOG_FILE, line);
    } catch {
      fileOk = false;
    }
  }
}

function safeJson(v: unknown) {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export const log = {
  info: (m: string, e?: unknown) => write('INFO', m, e),
  warn: (m: string, e?: unknown) => write('WARN', m, e),
  error: (m: string, e?: unknown) => write('ERROR', m, e),
};
