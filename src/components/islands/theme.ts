import { useSyncExternalStore } from 'react';

const subscribe = (cb: () => void) => {
  addEventListener('hayag:theme', cb);
  return () => removeEventListener('hayag:theme', cb);
};

/** Re-renders when the reader changes theme, so canvases can redraw in the new colors. */
export const useTheme = () =>
  useSyncExternalStore(
    subscribe,
    () => document.documentElement.dataset['theme'] ?? 'light',
    () => 'light',
  );

export const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
