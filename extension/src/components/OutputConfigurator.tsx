import {
  AUDIO_QUALITIES,
  OUTPUT_TYPES,
  VIDEO_TIERS,
  codecName,
  describeSourceAudio,
  describeSourceVideo,
  type AudioQuality,
  type OutputSettings,
  type OutputType,
  type SourceInfo,
  type VideoQuality,
} from '@tubeflow/shared';
import { Segmented, Select } from './ui/index.ts';

export interface MixedOutput {
  type: OutputType | null;
  videoQuality: VideoQuality | null;
  audioBitrate: AudioQuality | null;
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
  source,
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
  /** Source streams of a single probed item, to show what "Original" really is. */
  source?: SourceInfo | null;
  testId?: string;
}) {
  const showVideo = value.type !== 'mp3';
  const showAudio = value.type === 'mp3' || value.type === null;
  const srcVideo = describeSourceVideo(source?.video ?? null);
  const srcAudio = describeSourceAudio(source?.audio ?? null);
  const hint =
    value.type === 'original' && value.videoQuality && value.videoQuality !== 'best'
      ? `Source formats without re-encoding, limited to ${value.videoQuality}. Choose “${bestHeight ? `Best available (${bestHeight}p)` : 'Best available'}” for the full original.`
      : value.type === 'original' && (srcVideo || srcAudio)
        ? `Source as-is: ${[srcVideo, srcAudio && codecName(source?.audio?.codec)].filter(Boolean).join(' + ')}. Plays in VLC, IINA or Chrome; QuickTime may not open WebM.`
        : value.type === 'original'
          ? 'Source video and audio as-is, no re-encoding (usually WebM). Plays in VLC, IINA or Chrome.'
          : OUTPUT_TYPES.find((t) => t.value === value.type)?.hint;
  const audioHint =
    value.audioBitrate === 'original'
      ? `${srcAudio ?? 'The source audio stream'}, saved without re-encoding (${audioExt(source)}). ${audioExt(source) === '.m4a' ? 'Plays on most devices.' : 'Car stereos and many older players can’t play this; choose 320 for MP3.'}`
      : value.audioBitrate === null
        ? 'Mixed'
        : `Constant-bitrate MP3${srcAudio ? ` from ${srcAudio}` : ''}. Level adjusted so nothing clips.`;
  return (
    <div className="space-y-3" data-testid={testId}>
      <Field label="Format">
        <Segmented
          label="Output format"
          testId="format"
          value={value.type}
          // "Original" means original quality, so it starts at the best stream (still adjustable below).
          onChange={(type) => onChange(type === 'original' && qualities.includes('best') ? { type, videoQuality: 'best' } : { type })}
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
        <Field label="Audio quality">
          <Segmented
            label="Audio bitrate"
            testId="bitrate"
            size="sm"
            value={value.audioBitrate}
            onChange={(audioBitrate) => onChange({ audioBitrate })}
            options={AUDIO_QUALITIES.map((b) => ({ value: b, label: b === 'original' ? 'Original' : String(b), title: b === 'original' ? 'Source audio, no re-encoding' : `${b} kbps MP3` }))}
          />
          <p className="mt-1 text-[11.5px] leading-snug text-muted" data-testid="audio-hint">{audioHint}</p>
        </Field>
      )}
    </div>
  );
}

function audioExt(source: SourceInfo | null | undefined) {
  const c = codecName(source?.audio?.codec);
  return c === 'Opus' ? '.opus' : c === 'AAC' ? '.m4a' : c === 'Vorbis' ? '.ogg' : 'its own format';
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 text-[11.5px] font-medium text-muted">{label}</div>
      {children}
    </div>
  );
}
