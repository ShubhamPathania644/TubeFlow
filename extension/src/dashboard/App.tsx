import { HelperPanel } from '../components/HelperPanel.tsx';
import { Logo } from '../components/ui.tsx';

/** Stage 1 dashboard: helper connection and verification only. Queue, batch, history and settings arrive in Stage 2. */
export function App() {
  return (
    <div className="mx-auto max-w-3xl px-6 py-8">
      <header className="mb-6 flex items-center gap-2.5">
        <Logo size={28} />
        <h1 className="text-[17px] font-semibold tracking-tight">TubeFlow</h1>
      </header>
      <HelperPanel />
    </div>
  );
}
