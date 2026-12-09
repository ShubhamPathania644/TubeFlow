import { EXTENSION_ID, type DiagnosticsResult } from '@tubeflow/shared';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { backgroundApi } from '../services/backgroundApi.ts';
import type { HelperProblem, HelperStatus } from '../types/messages.ts';
import { formatBytes } from '../utils/format.ts';
import { HelperBadge } from './Brand.tsx';
import { Button, Spinner } from './ui/index.ts';

const GUIDANCE: Record<HelperProblem, string> = {
  'not-installed': 'The desktop helper isn’t registered with Chrome yet. It handles downloads, playlists and conversion.',
  forbidden: `The helper is registered for a different extension ID. Re-run the installer (this extension’s ID is ${EXTENSION_ID}).`,
  exited: 'The helper started but exited. Details are in ~/Library/Logs/TubeFlow/helper.log.',
  protocol: 'The extension and helper versions don’t match. Rebuild both from the same checkout.',
  communication: 'Chrome couldn’t read the helper’s output. Details are in ~/Library/Logs/TubeFlow/helper.log.',
  timeout: 'The helper didn’t respond in time.',
  unknown: 'The helper couldn’t be reached.',
};

/** One command that installs the tools, builds TubeFlow and registers the helper (see install.sh). */
export const INSTALL_COMMAND = '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/ShubhamPathania644/TubeFlow/main/install.sh)"';

/** The setup command with a Copy button and what happens next. */
export function InstallCommand() {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(INSTALL_COMMAND);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="space-y-2" data-testid="install-command">
      <p className="text-[12px]">
        Open <b>Terminal</b> (⌘-Space, type “Terminal”), paste this command and press Return. It installs what’s missing
        (Homebrew, yt-dlp, FFmpeg, Node), sets up TubeFlow and connects it to Chrome. It may ask for your Mac password.
      </p>
      <div className="flex items-start gap-2">
        <pre className="min-w-0 flex-1 select-all whitespace-pre-wrap break-all rounded-md bg-fg/[0.06] p-2.5 font-mono text-[11px] leading-5">{INSTALL_COMMAND}</pre>
        <Button size="sm" variant="primary" onClick={copy} data-testid="copy-install">
          {copied ? <><Check className="size-3" />Copied</> : <><Copy className="size-3" />Copy</>}
        </Button>
      </div>
      <p className="text-[12px] text-muted">When it says “TubeFlow is installed”, come back here and click <b>Connect</b>.</p>
    </div>
  );
}

export function HelperPanel({ status }: { status: HelperStatus | null }) {
  const [diag, setDiag] = useState<DiagnosticsResult | null>(null);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const connected = status?.state === 'connected';

  const reconnect = async () => {
    if (connected) await backgroundApi.disconnectHelper();
    await backgroundApi.connectHelper();
  };

  const runDiagnostics = async () => {
    setRunning(true);
    setDiagError(null);
    try {
      const r = await backgroundApi.call({ type: 'diagnostics' });
      if (r.ok) setDiag(r.result as DiagnosticsResult);
      else setDiagError(r.error.message);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <HelperBadge status={status} />
        {connected && status.hello && (
          <span className="text-[12px] text-muted" data-testid="hello">
            v{status.hello.helperVersion} · protocol v{status.hello.protocolVersion} · Node {status.hello.nodeVersion} · pid {status.hello.pid}
          </span>
        )}
        <span className="ml-auto flex gap-2">
          <Button size="sm" onClick={reconnect} disabled={status?.state === 'connecting'} data-testid="connect">
            <RefreshCw className="size-3" />{connected ? 'Reconnect' : 'Connect'}
          </Button>
          <Button size="sm" onClick={runDiagnostics} disabled={!connected || running} data-testid="run-diagnostics">
            {running ? <><Spinner className="size-3" />Running…</> : 'Run diagnostics'}
          </Button>
        </span>
      </div>

      {status?.state === 'error' && (
        <div className="space-y-2 rounded-lg bg-bad/[0.06] p-3" data-testid="helper-error" data-problem={status.problem}>
          <p>{GUIDANCE[status.problem ?? 'unknown']}</p>
          <p className="text-[12px] text-muted">Chrome reported: {status.message}</p>
          {status.problem === 'not-installed' && (
            <InstallCommand />
          )}
        </div>
      )}

      {diagError && <p className="text-bad">{diagError}</p>}
      {diag && (
        <div className="space-y-2" data-testid="diagnostics" data-ready={diag.ready}>
          <table className="w-full text-left text-[12px]">
            <tbody>
              {diag.binaries.map((b) => (
                <tr key={b.name} className="border-t border-line first:border-t-0">
                  <td className="py-1.5 pr-3">
                    <span className={`mr-2 inline-block size-[7px] rounded-full ${b.version ? 'bg-ok' : b.required ? 'bg-bad' : 'bg-warn'}`} />
                    {b.name}
                    {!b.required && <span className="text-muted"> · recommended</span>}
                  </td>
                  <td className="pr-3 tabular-nums">{b.version ?? <span className="text-bad">{b.error}</span>}</td>
                  <td className="font-mono text-[11px] text-muted">{b.path ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[12px]">
            MP3 conversion test:{' '}
            {diag.conversionSelfTest.ok ? <span className="text-ok">passed</span> : <span className="text-bad">failed — {diag.conversionSelfTest.error}</span>}
            <span className="text-muted">
              {' '}· {diag.conversionSelfTest.progressSamples.length} progress updates · {formatBytes(diag.conversionSelfTest.outputBytes)} ·{' '}
              {diag.conversionSelfTest.outputBitrate ? `${diag.conversionSelfTest.outputBitrate / 1000} kbps` : '—'} · {diag.conversionSelfTest.durationMs} ms
            </span>
          </p>
        </div>
      )}
    </div>
  );
}
