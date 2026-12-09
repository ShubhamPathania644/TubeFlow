import { extractUrls, playlistUrl } from '@tubeflow/shared';
import { ClipboardPaste, ListVideo, Plus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { request } from '../services/backgroundApi.ts';
import { plural } from '../utils/format.ts';
import { useRightsGate } from './RightsGate.tsx';
import { Button, useToast } from './ui/index.ts';

/**
 * URL entry: accepts one or many links (paste a list, one per line). Videos go straight to the queue;
 * playlists open the import sheet so the user can pick items.
 */
export function AddMediaBar({ onImportPlaylist }: { onImportPlaylist: (url: string) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const toast = useToast();
  const gate = useRightsGate();

  const parsed = useMemo(() => extractUrls(text), [text]);
  const videos = parsed.flatMap((p) => (p.parsed.ok && p.parsed.kind === 'video' ? [p.parsed] : []));
  const playlists = parsed.flatMap((p) => (p.parsed.ok && p.parsed.kind === 'playlist' ? [p.parsed] : []));
  const invalid = parsed.filter((p) => !p.parsed.ok);
  const playlistHint = parsed.length === 1 && videos[0]?.playlistId ? videos[0].playlistId : null;
  const rows = Math.min(6, Math.max(1, text.split('\n').length));

  const submit = () =>
    gate(async () => {
      if (!videos.length && !playlists.length) return;
      setBusy(true);
      try {
        if (videos.length) {
          const r = await request({ kind: 'queue:addUrls', urls: videos.map((v) => v.canonicalUrl) });
          const parts = [];
          if (r.added.length) parts.push(`Added ${plural(r.added.length, 'video')}`);
          if (r.duplicates.length) parts.push(`${plural(r.duplicates.length, 'video')} already in the queue`);
          toast(parts.join(' · '), r.added.length ? 'ok' : 'info');
        }
        if (playlists[0]) {
          onImportPlaylist(playlists[0].canonicalUrl);
          if (playlists.length > 1) toast('Playlists are imported one at a time. The others are still in the field.', 'info');
        }
        // Keep what wasn't handled (invalid entries, extra playlists) so nothing is silently dropped.
        setText([...invalid.map((i) => i.input), ...playlists.slice(1).map((p) => p.canonicalUrl)].join('\n'));
      } catch (e) {
        toast((e as Error).message, 'bad');
      } finally {
        setBusy(false);
      }
    });

  const paste = async () => {
    try {
      const clip = (await navigator.clipboard.readText()).trim();
      if (!clip) return toast('The clipboard is empty.', 'info');
      setText((t) => (t.trim() ? `${t.trim()}\n${clip}` : clip));
      ref.current?.focus();
    } catch {
      toast('Clipboard access was denied. Paste with ⌘V instead.', 'bad');
    }
  };

  return (
    <div className="space-y-1.5" data-testid="add-media">
      <div className="flex items-start gap-2">
        <div className="relative flex-1">
          <textarea
            ref={ref}
            data-testid="add-input"
            rows={rows}
            value={text}
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Paste YouTube video or playlist links — one per line"
            className="block w-full resize-none rounded-lg border border-line bg-raised px-3 py-[7px] text-[13px] leading-5 shadow-[inset_0_1px_1px_rgb(0_0_0/0.03)] outline-none transition-colors placeholder:text-faint focus:border-accent"
          />
        </div>
        <Button onClick={paste} title="Paste from clipboard" data-testid="paste" className="h-[36px]">
          <ClipboardPaste className="size-3.5" /> Paste
        </Button>
        <Button variant="primary" onClick={submit} disabled={busy || (!videos.length && !playlists.length)} data-testid="add-submit" className="h-[36px]">
          <Plus className="size-3.5" /> Add
        </Button>
      </div>
      <div className="flex min-h-[18px] items-center gap-3 px-1 text-[11.5px]" data-testid="add-hint">
        {!text.trim() ? (
          <span className="text-muted">Press Return to add. Shift-Return for a new line.</span>
        ) : (
          <>
            {videos.length > 0 && <span className="text-muted">{plural(videos.length, 'video')}</span>}
            {playlists.length > 0 && <span className="text-muted">{plural(playlists.length, 'playlist')}</span>}
            {invalid.length > 0 && (
              <span className="text-bad" title={invalid.map((i) => i.input).join('\n')}>
                {plural(invalid.length, 'link')} not supported — only YouTube videos and playlists
              </span>
            )}
            {playlistHint && (
              <button type="button" className="inline-flex items-center gap-1 text-accent hover:underline" onClick={() => gate(() => onImportPlaylist(playlistUrl(playlistHint)))}>
                <ListVideo className="size-3" /> This video is in a playlist — import the playlist instead
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
