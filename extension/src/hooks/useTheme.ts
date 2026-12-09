import { useEffect } from 'react';
import type { ThemeSetting } from '../types/models.ts';

export function resolveTheme(setting: ThemeSetting): 'light' | 'dark' {
  if (setting !== 'system') return setting;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function applyTheme(setting: ThemeSetting) {
  document.documentElement.dataset.resolvedTheme = resolveTheme(setting);
  document.documentElement.dataset.themeSetting = setting;
}

/** Applies the theme setting and, for "system", follows OS appearance changes live. */
export function useTheme(setting: ThemeSetting | undefined) {
  useEffect(() => {
    if (!setting) return;
    applyTheme(setting);
    if (setting !== 'system') return;
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const l = () => applyTheme('system');
    mq.addEventListener('change', l);
    return () => mq.removeEventListener('change', l);
  }, [setting]);
}
