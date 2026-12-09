import { EXTENSION_ID, VIDEO_TIERS, AUDIO_BITRATES, type AudioBitrate, type OutputSettings, type VideoQuality } from '@tubeflow/shared';
import { Monitor, Moon, Sun } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { HelperPanel } from '../components/HelperPanel.tsx';
import { RIGHTS_TEXT } from '../components/RightsGate.tsx';
import { Button, Segmented, Select, Sheet, Stepper, Switch, useToast } from '../components/ui/index.ts';
import type { OutputDirInfo } from '@tubeflow/shared';
import { backgroundApi, request } from '../services/backgroundApi.ts';
import type { HelperStatus } from '../types/messages.ts';
import { MAX_CONCURRENT_LIMIT, type PersistedState, type Settings } from '../types/models.ts';
import { plural } from '../utils/format.ts';
import { PageHeader } from './PageHeader.tsx';

function Section({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <section>
      <h2 className="mb-1.5 px-1 text-[12px] font-semibold text-muted">{title}</h2>
      <div className="divide-y divide-line rounded-xl border border-line bg-raised">{children}</div>
      {footer && <p className="mt-1.5 px-1 text-[11.5px] leading-snug text-muted">{footer}</p>}
    </section>
  );
}

function Row({ label, detail, children }: { label: string; detail?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-[44px] items-center gap-4 px-4 py-2">
      <div className="min-w-0 flex-1">
        <div>{label}</div>
        {detail && <div className="text-[11.5px] text-muted">{detail}</div>}
      </div>
      <div className="flex shrink-0 items-center">{children}</div>
    </div>
  );
}

export function SettingsPage({ state, helper }: { state: PersistedState; helper: HelperStatus | null }) {
  const s = state.settings;
  const toast = useToast();
  const [confirmClear, setConfirmClear] = useState(false);
  // Arriving from "Finish setup": bring the helper section (with the install command) into view.
  const helperRef = useRef<HTMLDivElement>(null);
  const needsSetup = helper?.state === 'error' && helper.problem === 'not-installed';
  useEffect(() => {
    if (needsSetup) helperRef.current?.scrollIntoView({ block: 'center' });
  }, [needsSetup]);

  const update = (patch: Partial<Settings>) => request({ kind: 'settings:update', patch }).catch((e: Error) => toast(e.message, 'bad'));
  const setOutput = (patch: Partial<OutputSettings>) => update({ defaultOutput: { ...s.defaultOutput, ...patch } });
  const clearHistory = async () => {
    const r = await request({ kind: 'history:clear' });
    toast(`Cleared ${plural(r.removed, 'entry', 'entries')}`, 'info');
    setConfirmClear(false);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title="Settings" />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[640px] space-y-6 px-5 py-6" data-testid="settings">
          <Section title="Defaults for new items">
            <Row label="Format">
              <div className="w-[220px]">
                <Segmented label="Default format" testId="settings-format" value={s.defaultOutput.type} onChange={(type) => setOutput({ type })}
                  options={[{ value: 'mp4', label: 'Video' }, { value: 'mp3', label: 'Audio' }, { value: 'original', label: 'Original' }]} />
              </div>
            </Row>
            <Row label="Video quality" detail="Videos that don’t reach it use their best lower quality.">
              <Select aria-label="Default video quality" data-testid="settings-quality" value={s.defaultOutput.videoQuality} onChange={(e) => setOutput({ videoQuality: e.target.value as VideoQuality })} className="w-[160px]">
                {VIDEO_TIERS.map((t) => <option key={t.value} value={t.value}>{t.value}</option>)}
                <option value="best">Best available</option>
              </Select>
            </Row>
            <Row label="Audio quality" detail="MP3 bitrate, or Original to keep the source audio without re-encoding.">
              <Select aria-label="Default audio quality" data-testid="settings-bitrate" value={s.defaultOutput.audioBitrate} onChange={(e) => setOutput({ audioBitrate: e.target.value === 'original' ? 'original' : (Number(e.target.value) as AudioBitrate) })} className="w-[160px]">
                {AUDIO_BITRATES.map((b) => <option key={b} value={b}>{b} kbps MP3</option>)}
                <option value="original">Original</option>
              </Select>
            </Row>
          </Section>

          <Section title="Downloads" footer="The desktop helper writes files directly, so any folder in your home folder or on an external volume works. Unfinished parts are kept in a hidden .tubeflow-partial folder there so paused downloads can resume.">
            <SaveToRow outputDir={s.outputDir} helperConnected={helper?.state === 'connected'} onChange={(outputDir) => update({ outputDir })} />
            <Row label="Simultaneous jobs" detail="How many videos are processed at the same time.">
              <Stepper label="Maximum concurrent jobs" value={s.maxConcurrent} min={1} max={MAX_CONCURRENT_LIMIT} onChange={(maxConcurrent) => update({ maxConcurrent })} />
            </Row>
          </Section>

          <Section title="Behavior">
            <Row label="Add the current tab automatically" detail="When you open the toolbar popup on a YouTube video, add it to the queue.">
              <Switch label="Add the current tab automatically" testId="settings-autoadd" checked={s.autoAddCurrentTab} onChange={(autoAddCurrentTab) => update({ autoAddCurrentTab })} />
            </Row>
          </Section>

          <Section title="Appearance">
            <Row label="Theme">
              <div className="w-[240px]">
                <Segmented label="Theme" testId="settings-theme" value={s.theme} onChange={(theme) => update({ theme })}
                  options={[
                    { value: 'system', label: <span className="inline-flex items-center gap-1"><Monitor className="size-3" />System</span> },
                    { value: 'light', label: <span className="inline-flex items-center gap-1"><Sun className="size-3" />Light</span> },
                    { value: 'dark', label: <span className="inline-flex items-center gap-1"><Moon className="size-3" />Dark</span> },
                  ]} />
              </div>
            </Row>
          </Section>

          <Section title="Desktop helper" footer="The helper runs yt-dlp and FFmpeg on your Mac. Chrome starts it only while TubeFlow is using it.">
            <div className="p-4" ref={helperRef}><HelperPanel status={helper} /></div>
          </Section>

          <Section title="Data">
            <Row label="Download history" detail={plural(state.history.length, 'entry', 'entries')}>
              <Button variant="danger" size="sm" onClick={() => setConfirmClear(true)} disabled={!state.history.length}>Clear history…</Button>
            </Row>
            <Row label="Permitted use" detail={s.rightsAcknowledged ? 'You confirmed you only add media you’re authorized to download.' : 'You’ll be asked to confirm before adding media.'}>
              {s.rightsAcknowledged && <Button size="sm" onClick={() => update({ rightsAcknowledged: false })}>Ask again</Button>}
            </Row>
          </Section>
          <p className="px-1 text-[11.5px] leading-snug text-muted">{RIGHTS_TEXT}</p>
          <p className="px-1 text-[11px] text-faint">TubeFlow {chrome.runtime.getManifest().version} · {EXTENSION_ID}</p>
        </div>
      </div>
      <Sheet
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        width={400}
        title="Clear download history?"
        footer={<><Button onClick={() => setConfirmClear(false)}>Cancel</Button><Button variant="primary" className="!bg-bad" onClick={clearHistory}>Clear</Button></>}
      >
        <p>This removes the list only. Downloaded files stay where they are.</p>
      </Sheet>
    </div>
  );
}

/** Output folder: resolved and validated by the helper, chosen with the macOS folder picker. */
function SaveToRow({ outputDir, helperConnected, onChange }: { outputDir: string | null; helperConnected: boolean; onChange: (dir: string | null) => Promise<unknown> }) {
  const toast = useToast();
  const [info, setInfo] = useState<OutputDirInfo | null>(null);
  const [choosing, setChoosing] = useState(false);
  useEffect(() => {
    if (!helperConnected) return setInfo(null);
    let alive = true;
    backgroundApi.helper({ type: 'resolveOutputDir', outputDir }).then(
      (r) => alive && setInfo(r),
      (e: Error) => alive && toast(e.message, 'bad'),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outputDir, helperConnected]);

  const choose = async () => {
    setChoosing(true);
    try {
      const r = await backgroundApi.helper({ type: 'chooseFolder', current: info?.path ?? outputDir });
      if (r.path) await onChange(r.path);
    } catch (e) {
      toast((e as Error).message, 'bad');
    } finally {
      setChoosing(false);
    }
  };
  const reveal = () => info && backgroundApi.helper({ type: 'openPath', path: info.path, reveal: false }).catch((e: Error) => toast(e.message, 'bad'));

  const shown = info?.path ?? outputDir ?? '~/Downloads/TubeFlow';
  const detail = !helperConnected
    ? 'Connect the desktop helper to change the folder.'
    : info && !info.exists
      ? 'Created with the first download.'
      : info && !info.writable
        ? 'This folder isn’t writable. Choose another.'
        : info?.isDefault
          ? 'Default folder.'
          : null;
  return (
    <div className="px-4 py-2.5" data-testid="settings-save-to">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <div>Save to</div>
          <div className="truncate font-mono text-[11.5px] text-muted" title={shown} data-testid="settings-output-dir">{shown}</div>
          {detail && <div className={`text-[11.5px] ${info && !info.writable && info.exists ? 'text-bad' : 'text-muted'}`}>{detail}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {info?.exists && <Button size="sm" variant="ghost" onClick={reveal}>Show in Finder</Button>}
          {outputDir !== null && <Button size="sm" variant="ghost" onClick={() => onChange(null)} data-testid="settings-output-default">Use default</Button>}
          <Button size="sm" onClick={choose} disabled={!helperConnected || choosing} data-testid="settings-choose-folder">{choosing ? 'Choosing…' : 'Choose…'}</Button>
        </div>
      </div>
    </div>
  );
}
