import { History, Inbox, Layers, Settings as SettingsIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { HelperBadge, Logo } from '../components/Brand.tsx';
import { PlaylistImportSheet } from '../components/PlaylistImportSheet.tsx';
import { RightsGateProvider } from '../components/RightsGate.tsx';
import { ToastProvider } from '../components/ui/index.ts';
import { useAppState } from '../hooks/useAppState.ts';
import { useHelperStatus } from '../hooks/useHelperStatus.ts';
import { useRoute, type View } from '../hooks/useRoute.ts';
import { useTheme } from '../hooks/useTheme.ts';
import { BatchesPage } from '../pages/BatchesPage.tsx';
import { HistoryPage } from '../pages/HistoryPage.tsx';
import { QueuePage } from '../pages/QueuePage.tsx';
import { SettingsPage } from '../pages/SettingsPage.tsx';
import type { PersistedState } from '../types/models.ts';

export function App({ initial }: { initial: PersistedState }) {
  const state = useAppState(initial) ?? initial;
  const helper = useHelperStatus(true);
  const [route, navigate] = useRoute();
  const [selectAllToken, setSelectAllToken] = useState(0);
  useTheme(state.settings.theme);

  const batch = route.batch ? (state.batches.find((b) => b.id === route.batch) ?? null) : null;
  const pending = state.items.filter((i) => i.status !== 'completed' && i.status !== 'canceled').length;

  const nav: { view: View; label: string; icon: ReactNode; count?: number }[] = [
    { view: 'queue', label: 'Queue', icon: <Inbox className="size-4" />, count: pending },
    { view: 'batches', label: 'Batches', icon: <Layers className="size-4" />, count: state.batches.length },
    { view: 'history', label: 'History', icon: <History className="size-4" />, count: state.history.length },
    { view: 'settings', label: 'Settings', icon: <SettingsIcon className="size-4" /> },
  ];

  return (
    <ToastProvider>
      <RightsGateProvider acknowledged={state.settings.rightsAcknowledged}>
        <div className="flex h-full min-w-[960px]">
          <nav className="flex w-[208px] shrink-0 flex-col border-r border-line bg-sidebar" aria-label="Sections">
            <div className="flex items-center gap-2 px-4 pb-4 pt-5">
              <Logo size={24} />
              <span className="text-[14px] font-semibold tracking-[-0.01em]">TubeFlow</span>
            </div>
            <ul className="space-y-0.5 px-2.5">
              {nav.map((n) => {
                const active = route.view === n.view;
                return (
                  <li key={n.view}>
                    <a
                      href={`#/${n.view}`}
                      data-testid={`nav-${n.view}`}
                      aria-current={active ? 'page' : undefined}
                      className={`flex h-7 items-center gap-2 rounded-md px-2 text-[13px] transition-colors ${active ? 'bg-fg/[0.08] font-medium text-fg' : 'text-fg/80 hover:bg-fg/[0.04]'}`}
                    >
                      <span className={active ? 'text-accent' : 'text-muted'}>{n.icon}</span>
                      {n.label}
                      {!!n.count && <span className="ml-auto text-[11.5px] text-muted tabular-nums">{n.count}</span>}
                    </a>
                  </li>
                );
              })}
            </ul>
            <a href="#/settings" className="mt-auto border-t border-line px-4 py-3 hover:bg-fg/[0.03]" title="Desktop helper settings">
              <HelperBadge status={helper} />
            </a>
          </nav>

          <main className="flex min-w-0 flex-1 flex-col">
            {route.view === 'queue' && (
              <QueuePage
                state={state}
                helper={helper}
                batch={batch}
                selectAllToken={selectAllToken}
                onClearBatch={() => navigate({ view: 'queue' })}
                onImportPlaylist={(url) => navigate({ view: 'queue', importUrl: url })}
              />
            )}
            {route.view === 'batches' && (
              <BatchesPage
                state={state}
                onOpenBatch={(id) => {
                  navigate({ view: 'queue', batch: id });
                  setSelectAllToken((t) => t + 1);
                }}
                onImportPlaylist={(url) => navigate({ view: 'batches', importUrl: url })}
              />
            )}
            {route.view === 'history' && <HistoryPage state={state} helper={helper} />}
            {route.view === 'settings' && <SettingsPage state={state} helper={helper} />}
          </main>
        </div>

        <PlaylistImportSheet
          url={route.importUrl}
          defaults={state.settings.defaultOutput}
          onClose={() => navigate({ view: route.view, batch: route.batch })}
          onAdded={() => navigate({ view: 'queue' })}
          onOpenSettings={() => navigate({ view: 'settings' })}
        />
      </RightsGateProvider>
    </ToastProvider>
  );
}
