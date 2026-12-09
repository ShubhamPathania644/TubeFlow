import { ShieldCheck } from 'lucide-react';
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { request } from '../services/backgroundApi.ts';
import { Button, Sheet } from './ui/index.ts';

export const RIGHTS_TEXT =
  'Only add media you own, that is licensed for download (for example Creative Commons), or that you have the rights holder’s permission to download. YouTube’s Terms of Service prohibit other downloading. TubeFlow can’t check this for you.';

const Ctx = createContext<(action: () => void) => void>((a) => a());

/** Wraps actions that add media: the first time, asks the user to confirm they're authorized. */
export const useRightsGate = () => useContext(Ctx);

export function RightsGateProvider({ acknowledged, children }: { acknowledged: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pending = useRef<(() => void) | null>(null);
  const gate = useCallback(
    (action: () => void) => {
      if (acknowledged) return action();
      pending.current = action;
      setOpen(true);
    },
    [acknowledged],
  );
  const accept = async () => {
    await request({ kind: 'settings:update', patch: { rightsAcknowledged: true } });
    setOpen(false);
    pending.current?.();
    pending.current = null;
  };
  return (
    <Ctx.Provider value={gate}>
      {children}
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        width={440}
        testId="rights-sheet"
        title={<span className="flex items-center gap-2"><ShieldCheck className="size-4 text-accent" />Before you add media</span>}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={accept} data-testid="rights-accept">I understand</Button>
          </>
        }
      >
        <p className="leading-relaxed">{RIGHTS_TEXT}</p>
        <p className="mt-3 text-muted">You’ll only be asked once. You can read this again in Settings.</p>
      </Sheet>
    </Ctx.Provider>
  );
}
