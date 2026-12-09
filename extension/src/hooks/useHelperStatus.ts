import { useEffect, useState } from 'react';
import { backgroundApi } from '../services/backgroundApi.ts';
import type { HelperStatus } from '../types/messages.ts';

/** Live helper connection status. With autoConnect, starts the helper (only if it is registered). */
export function useHelperStatus(autoConnect = true) {
  const [status, setStatus] = useState<HelperStatus | null>(null);
  useEffect(() => {
    const off = backgroundApi.onHelperStatus(setStatus);
    (autoConnect ? backgroundApi.connectHelper() : backgroundApi.getHelperStatus()).then(setStatus, () => {});
    return off;
  }, [autoConnect]);
  return status;
}
