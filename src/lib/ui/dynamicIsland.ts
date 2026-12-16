export type DynamicIslandMode = 'check' | 'face';

export interface DynamicIslandEventDetail {
  mode: DynamicIslandMode;
  label: string;
  autoHideMs?: number;
}

export const DYNAMIC_ISLAND_EVENT = 'tami:dynamic-island';

export function showDynamicIsland(
  mode: DynamicIslandMode,
  label: string,
  autoHideMs = 2400
): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<DynamicIslandEventDetail>(DYNAMIC_ISLAND_EVENT, {
      detail: { mode, label, autoHideMs },
    })
  );
}
