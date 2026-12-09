import type { AudioBitrate, AudioQuality, OutputSettings, SourceInfo, VideoQuality, OutputType } from '@tubeflow/shared';

/**
 * Lifecycle of a queue item.
 *  loading      – metadata being read (oEmbed, then helper probe)
 *  ready        – can be processed
 *  unavailable  – source refused (private, removed, live…); see statusMessage
 *  queued … canceled – processing states, driven by the download engine (Stage 4)
 */
export type ItemStatus =
  | 'loading'
  | 'ready'
  | 'unavailable'
  | 'queued'
  | 'downloading'
  | 'converting'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'canceled';

export const ACTIVE_STATUSES: ItemStatus[] = ['queued', 'downloading', 'converting', 'paused'];
/** A helper process is working on these right now; they can't be removed or reconfigured. */
export const RUNNING_STATUSES: ItemStatus[] = ['downloading', 'converting'];
/** Statuses from which "Download" (re)starts the job. Loading items start as soon as their details are read. */
export const STARTABLE_STATUSES: ItemStatus[] = ['ready', 'loading', 'failed', 'canceled', 'paused', 'completed'];

/** Where the item's metadata came from: none yet, YouTube oEmbed (title/channel), playlist listing, or a full helper probe. */
export type MetaSource = 'none' | 'oembed' | 'playlist' | 'helper';

export interface QueueItem {
  id: string;
  videoId: string;
  url: string;
  title: string;
  channel: string | null;
  thumbnail: string;
  durationSec: number | null;
  isLive: boolean;
  videoHeights: number[] | null;
  hasAudio: boolean | null;
  sizeEstimates: Record<string, number> | null;
  /** Best-quality source streams as reported by the helper probe; null until probed. */
  source: SourceInfo | null;
  metaSource: MetaSource;
  output: OutputSettings;
  status: ItemStatus;
  statusMessage: string | null;
  /** 0..1 when the engine reports real progress; null otherwise (never estimated). */
  progress: number | null;
  batchId: string | null;
  addedAt: number;
  updatedAt: number;
  attempts: number;
  /** Helper job id; kept across pause/failure so the helper resumes from partial files. */
  jobId: string | null;
  phase: 'downloading' | 'merging' | 'converting' | null;
  bytesDone: number | null;
  bytesTotal: number | null;
  /** bytes/s and seconds, as reported by yt-dlp. */
  speed: number | null;
  eta: number | null;
  queuedAt: number | null;
  /** Start automatically once metadata has loaded (Download pressed while still loading). */
  autoStart: boolean;
  outputPath: string | null;
}

export interface Batch {
  id: string;
  name: string;
  kind: 'playlist' | 'urls';
  sourceUrl: string | null;
  createdAt: number;
}

export interface HistoryEntry {
  id: string;
  videoId: string;
  url: string;
  title: string;
  fileName: string;
  format: string;
  sizeBytes: number | null;
  status: 'completed' | 'failed';
  error: string | null;
  completedAt: number;
  /** Absolute path of the file the helper wrote. */
  outputPath: string | null;
}

export type ThemeSetting = 'system' | 'light' | 'dark';

export interface Settings {
  defaultOutput: OutputSettings;
  maxConcurrent: number;
  /** Absolute folder the helper saves into; null = ~/Downloads/TubeFlow. */
  outputDir: string | null;
  autoAddCurrentTab: boolean;
  theme: ThemeSetting;
  rightsAcknowledged: boolean;
}

export interface PersistedState {
  items: QueueItem[];
  batches: Batch[];
  history: HistoryEntry[];
  settings: Settings;
}

export const STORAGE_KEYS: { [K in keyof PersistedState]: string } = {
  items: 'tf.items',
  batches: 'tf.batches',
  history: 'tf.history',
  settings: 'tf.settings',
};

export const DEFAULT_SETTINGS: Settings = {
  defaultOutput: { type: 'mp4', videoQuality: '1080p', audioBitrate: 192 },
  maxConcurrent: 2,
  outputDir: null,
  autoAddCurrentTab: false,
  theme: 'system',
  rightsAcknowledged: false,
};

export const MAX_CONCURRENT_LIMIT = 5;
export const HISTORY_LIMIT = 500;

/** Fields added after Stage 2; applied to items read from older storage. */
export const ITEM_DEFAULTS: Pick<QueueItem, 'source' | 'jobId' | 'phase' | 'bytesDone' | 'bytesTotal' | 'speed' | 'eta' | 'queuedAt' | 'autoStart' | 'outputPath'> = {
  source: null,
  jobId: null,
  phase: null,
  bytesDone: null,
  bytesTotal: null,
  speed: null,
  eta: null,
  queuedAt: null,
  autoStart: false,
  outputPath: null,
};

export type { AudioBitrate, AudioQuality, OutputSettings, OutputType, SourceInfo, VideoQuality };
