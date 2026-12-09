import { Button, HelperBadge, Logo } from '../components/ui.tsx';
import { useHelperStatus } from '../hooks/useHelperStatus.ts';

/** Stage 1 popup: helper status and a way into the dashboard. Quick-add and recent downloads arrive in Stage 2. */
export function Popup() {
  const status = useHelperStatus();
  const openDashboard = async () => {
    const url = chrome.runtime.getURL('src/dashboard/index.html');
    const [existing] = await chrome.tabs.query({ url });
    if (existing?.id !== undefined) {
      await chrome.tabs.update(existing.id, { active: true });
      if (existing.windowId !== undefined) await chrome.windows.update(existing.windowId, { focused: true });
    } else {
      await chrome.tabs.create({ url });
    }
    window.close();
  };
  return (
    <div className="w-[320px] space-y-4 p-4">
      <header className="flex items-center gap-2">
        <Logo />
        <span className="text-[14px] font-semibold">TubeFlow</span>
        <span className="ml-auto"><HelperBadge status={status} /></span>
      </header>
      <Button variant="primary" className="w-full justify-center" onClick={openDashboard}>Open dashboard</Button>
    </div>
  );
}
