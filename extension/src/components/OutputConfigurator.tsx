import { AUDIO_BITRATES, OUTPUT_TYPES, VIDEO_TIERS, type AudioBitrate, type OutputSettings, type OutputType, type VideoQuality } from '@tubeflow/shared';
import { Segmented, Select } from './ui/index.ts';

export interface MixedOutput {
  type: OutputType | null;
  videoQuality: VideoQuality | null;
  audioBitrate: AudioBitrate | null;
}

/** Collapse several items' settings into one value per field, null where they differ. */
export function mergeOutputs(outputs: OutputSettings[]): MixedOutput {
  const same = <K extends keyof OutputSettings>(k: K) => (outputs.every((o) => o[k] === outputs[0]![k]) ? outputs[0]![k] : null);
  return outputs.length ? { type: same('type'), videoQuality: same('videoQuality'), audioBitrate: same('audioBitrate') } : { type: null, videoQuality: null, audioBitrate: null };
}

const QUALITY_LABEL: Record<VideoQuality, string> = { '360p': '360p', '480p': '480p', '720p': '720p', '1080p': '1080p', best: 'Best available' };

export function OutputConfigurator({
  value,
  onChange,
  types = OUTPUT_TYPES.map((t) => t.value),
  qualities = [...VIDEO_TIERS.map((t) => t.value), 'best'],
  bestHeight,
  testId,
}: {
  value: MixedOutput;
  onChange: (patch: Partial<OutputSettings>) => void;
  /** Only these output types are offered (others appear disabled). */
  types?: OutputType[];
  /** Only these qualities are listed. */
  qualities?: VideoQuality[];
  /** Real resolution behind "Best available", when known. */
  bestHeight?: number | null;
  testId?: string;
}) {
  const showVideo = value.type !== 'mp3';
  const showAudio = value.type === 'mp3' || value.type === null;
  const hint = OUTPUT_TYPES.find((t) => t.value === value.type)?.hint;
  return (
    <div className="space-y-3" data-testid={testId}>
      <Field label="Format">
        <Segmented
          label="Output format"
          testId="format"
          value={value.type}
          onChange={(type) => onChange({ type })}
          options={OUTPUT_TYPES.map((t) => ({ value: t.value, label: t.label, disabled: !types.includes(t.value), title: types.includes(t.value) ? t.hint : 'Not available for this media' }))}
        />
        <p className="mt-1 text-[11.5px] text-muted">{hint ?? 'Mixed formats'}</p>
      </Field>
      {showVideo && (
        <Field label="Video quality">
          {qualities.length ? (
            <Select
              aria-label="Video quality"
              data-testid="quality"
              className="w-full"
              value={value.videoQuality ?? ''}
              onChange={(e) => onChange({ videoQuality: e.target.value as VideoQuality })}
            >
              {value.videoQuality === null && <option value="" disabled>Mixed</option>}
              {qualities.map((q) => (
                <option key={q} value={q}>
                  {q === 'best' && bestHeight ? `Best available (${bestHeight}p)` : QUALITY_LABEL[q]}
                </option>
              ))}
            </Select>
          ) : (
            <p className="text-muted">No video streams.</p>
          )}
        </Field>
      )}
      {showAudio && (
        <Field label="Audio bitrate">
          <Segmented
            label="Audio bitrate"
            testId="bitrate"
            size="sm"
            value={value.audioBitrate}
            onChange={(audioBitrate) => onChange({ audioBitrate })}
            options={AUDIO_BITRATES.map((b) => ({ value: b, label: String(b) }))}
          />
          <p className="mt-1 text-[11.5px] text-muted">kbps, constant bitrate MP3</p>
        </Field>
      )}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-[11.5px] font-medium text-muted">{label}</div>
      {children}
    </div>
  );
}
