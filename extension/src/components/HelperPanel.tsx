import { useState } from 'react';
import type { DiagnosticsResult, ProbeResult } from '@tubeflow/shared';
import { EXTENSION_ID, parseMediaUrl } from '@tubeflow/shared';
import { useHelperStatus } from '../hooks/useHelperStatus.ts';
import { backgroundApi } from '../services/backgroundApi.ts';
import type { HelperProblem } from '../types/messages.ts';
import { formatBytes, formatDuration } from '../utils/format.ts';
import { Button, Card, HelperBadge } from './ui.tsx';

const GUIDANCE: Record<HelperProblem, string> = {
  'not-installed': 'The desktop helper is not registered with Chrome.',
  forbidden: `The helper is registered for a different extension ID. Re-run the installer (this extension's ID is ${EXTENSION_ID}).`,
  exited: 'The helper started but exited. Check ~/Library/Logs/TubeFlow/helper.log.',
  protocol: 'The extension and helper versions are incompatible. Rebuild both from the same checkout.',
  communication: 'Chrome could not read the helper’s output. Check ~/Library/Logs/TubeFlow/helper.log.',
  timeout: 'The helper did not respond in time.',
  unknown: 'The helper could not be reached.',
};

export function HelperPanel() {
  const status = useHelperStatus();
  const [diag, setDiag] = useState<DiagnosticsResult | null>(null);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'diag' | 'probe' | null>(null);
  const [url, setUrl] = useState('');
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);

  const runDiagnostics = async () => {
    setBusy('diag');
    setDiagError(null);
    const r = await backgroundApi.call({ type: 'diagnostics' });
    setBusy(null);
    if (r.ok) setDiag(r.result as DiagnosticsResult);
    else setDiagError(r.error.message);
  };

  const runProbe = async () => {
    const parsed = parseMediaUrl(url);
    setProbe(null);
    if (!parsed.ok) {
      setProbeError(parsed.reason === 'unsupported-source' ? 'Only YouTube URLs are supported.' : 'That is not a valid YouTube video or playlist URL.');
      return;
    }
    setBusy('probe');
    setProbeError(null);
    const r = await backgroundApi.call({ type: 'probe', url: parsed.canonicalUrl });
    setBusy(null);
    if (r.ok) setProbe(r.result as ProbeResult);
    else setProbeError(r.error.message);
  };

  const connected = status?.state === 'connected';

  /** Connect, or when already connected, restart the helper process with a fresh connection. */
  const reconnect = async () => {
    if (connected) await backgroundApi.disconnectHelper();
    await backgroundApi.connectHelper();
  };

  return (
    <div className="space-y-4">
      <Card
        title="Desktop helper"
        actions={
          <>
            <HelperBadge status={status} />
            <Button onClick={reconnect} disabled={status?.state === 'connecting'} data-testid="connect">
              {connected ? 'Reconnect' : 'Connect'}
            </Button>
          </>
        }
      >
        {connected && status.hello ? (
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-[12.5px]" data-testid="hello">
            <dt className="text-muted">Helper version</dt><dd>{status.hello.helperVersion}</dd>
            <dt className="text-muted">Protocol</dt><dd>v{status.hello.protocolVersion}</dd>
            <dt className="text-muted">Runtime</dt><dd>Node {status.hello.nodeVersion} · {status.hello.platform}/{status.hello.arch} · pid {status.hello.pid}</dd>
          </dl>
        ) : status?.state === 'error' ? (
          <div className="space-y-2 text-[12.5px]" data-testid="helper-error" data-problem={status.problem}>
            <p>{GUIDANCE[status.problem ?? 'unknown']}</p>
            <p className="text-muted">Chrome reported: {status.message}</p>
            {status.problem === 'not-installed' && (
              <pre className="rounded-md bg-fg/5 p-3 font-mono text-[12px] leading-5">{`brew install yt-dlp ffmpeg deno
cd <TubeFlow checkout>
npm install
npm run helper:install`}</pre>
            )}
          </div>
        ) : (
          <p className="text-muted">Starting the helper…</p>
        )}
      </Card>

      <Card title="Diagnostics" actions={<Button onClick={runDiagnostics} data-testid="run-diagnostics" disabled={!connected || busy !== null}>{busy === 'diag' ? 'Running…' : 'Run diagnostics'}</Button>}>
        {diagError && <p className="text-bad">{diagError}</p>}
        {!diag && !diagError && <p className="text-muted">Checks yt-dlp, FFmpeg, ffprobe and Deno, then encodes a test tone to MP3.</p>}
        {diag && (
          <div className="space-y-3" data-testid="diagnostics" data-ready={diag.ready}>
            <table className="w-full text-left text-[12.5px]">
              <thead className="text-muted"><tr><th className="font-normal">Tool</th><th className="font-normal">Version</th><th className="font-normal">Path</th></tr></thead>
              <tbody>
                {diag.binaries.map((b) => (
                  <tr key={b.name} className="border-t border-line">
                    <td className="py-1.5">
                      <span className={`mr-2 inline-block size-2 rounded-full ${b.version ? 'bg-ok' : b.required ? 'bg-bad' : 'bg-warn'}`} />
                      {b.name}{!b.required && <span className="text-muted"> (recommended)</span>}
                    </td>
                    <td>{b.version ?? <span className="text-bad">{b.error}</span>}</td>
                    <td className="font-mono text-[11.5px] text-muted">{b.path ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-[12.5px]">
              MP3 conversion test:{' '}
              {diag.conversionSelfTest.ok ? (
                <span className="text-ok">passed</span>
              ) : (
                <span className="text-bad">failed — {diag.conversionSelfTest.error}</span>
              )}
              <span className="text-muted">
                {' '}· {diag.conversionSelfTest.progressSamples.length} progress updates · {formatBytes(diag.conversionSelfTest.outputBytes)} ·{' '}
                {diag.conversionSelfTest.outputBitrate ? `${diag.conversionSelfTest.outputBitrate / 1000} kbps` : '—'} · {diag.conversionSelfTest.durationMs} ms
              </span>
            </p>
          </div>
        )}
      </Card>

      <Card title="Metadata probe (yt-dlp)">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void runProbe(); }}>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://www.youtube.com/watch?v=…"
            data-testid="probe-url"
            className="h-7 flex-1 rounded-md border border-line bg-bg px-2.5 outline-none focus:border-accent"
          />
          <Button variant="primary" type="submit" data-testid="probe" disabled={!connected || busy !== null || !url.trim()}>{busy === 'probe' ? 'Reading…' : 'Probe'}</Button>
        </form>
        {probeError && <p className="mt-3 text-bad">{probeError}</p>}
        {probe?.kind === 'video' && (
          <div className="mt-3 flex gap-3" data-testid="probe-result">
            {probe.thumbnail && <img src={probe.thumbnail} alt="" className="h-[72px] w-32 rounded-md object-cover" />}
            <div className="space-y-0.5 text-[12.5px]">
              <p className="font-medium">{probe.title}</p>
              <p className="text-muted">{probe.channel} · {formatDuration(probe.durationSec)}{probe.isLive && ' · live'}</p>
              <p className="text-muted">Video: {probe.videoHeights.map((h) => `${h}p`).join(', ') || 'none'} · Audio: {probe.hasAudio ? 'yes' : 'no'}</p>
            </div>
          </div>
        )}
        {probe?.kind === 'playlist' && (
          <div className="mt-3 text-[12.5px]" data-testid="probe-result">
            <p className="font-medium">{probe.title}</p>
            <p className="text-muted">{probe.channel} · {probe.entries.length} videos</p>
          </div>
        )}
      </Card>
    </div>
  );
}
