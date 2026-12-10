import { outputChoices, outputKey, parseOutputKey, type OutputSettings, type StreamInfo } from '@tubeflow/shared';
import type { MouseEvent } from 'react';
import { Select } from './ui/index.ts';

/**
 * Format + quality in one menu (MP4 · 720p, MP3 · 320 kbps, Original audio, Original · Best).
 * `value` null shows "Mixed" (several items with different settings).
 */
export function OutputPicker({
  value,
  onChange,
  info,
  label,
  placeholder = 'Mixed',
  className = '',
  testId,
}: {
  value: OutputSettings | null;
  onChange: (patch: Partial<OutputSettings>) => void;
  /** Streams of one item, to list only what it offers. Omit for a menu covering many items. */
  info?: StreamInfo | null;
  label: string;
  placeholder?: string;
  className?: string;
  testId?: string;
}) {
  const groups = outputChoices(info, value);
  const key = value ? outputKey(value) : '';
  return (
    <Select
      aria-label={label}
      title={label}
      data-testid={testId}
      className={className}
      value={key}
      onClick={(e: MouseEvent) => e.stopPropagation()}
      onChange={(e) => {
        const patch = parseOutputKey(e.target.value);
        if (patch) onChange(patch);
      }}
    >
      {!value && <option value="" disabled>{placeholder}</option>}
      {groups.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.choices.map((c) => (
            <option key={c.key} value={c.key}>{c.label}</option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}
