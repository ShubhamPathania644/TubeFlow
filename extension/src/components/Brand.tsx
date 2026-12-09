import type { HelperStatus } from '../types/messages.ts';

export function Logo({ size = 22 }: { size?: number }) {
  return <img src="/icons/128.png" width={size} height={size} alt="" className="rounded-[22%] shadow-[0_1px_2px_rgb(0_0_0/0.15)]" draggable={false} />;
}

const DOT: Record<HelperStatus['state'], string> = {
  connected: 'bg-ok',
  connecting: 'bg-warn animate-pulse',
  disconnected: 'bg-faint',
  error: 'bg-bad',
};
const LABEL: Record<HelperStatus['state'], string> = {
  connected: 'Helper connected',
  connecting: 'Connecting…',
  disconnected: 'Helper idle',
  error: 'Helper unavailable',
};

export function HelperBadge({ status, compact = false }: { status: HelperStatus | null; compact?: boolean }) {
  const s = status?.state ?? 'connecting';
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-muted" data-testid="helper-badge" data-state={s} title={status?.message ?? LABEL[s]}>
      <span className={`size-[7px] rounded-full ${DOT[s]}`} />
      {!compact && LABEL[s]}
    </span>
  );
}
