import { Film } from 'lucide-react';
import { useState } from 'react';
import { formatDuration } from '../utils/format.ts';

export function Thumb({ src, durationSec, className = 'h-[54px] w-24' }: { src: string; durationSec?: number | null; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={`relative shrink-0 overflow-hidden rounded-md bg-fg/[0.06] ${className}`}>
      {failed ? (
        <Film className="absolute left-1/2 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 text-faint" />
      ) : (
        <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)} className="size-full object-cover" />
      )}
      {durationSec != null && (
        <span className="absolute bottom-1 right-1 rounded-[3px] bg-black/75 px-1 text-[10px] font-medium leading-[15px] text-white tabular-nums">{formatDuration(durationSec)}</span>
      )}
    </div>
  );
}
