export const URL_SYNC_EVENT = 'tanacolis:url-sync';

export interface HistoryNavState {
  __navIdx?: number;
}

export function getNavIndex(): number {
  if (typeof window === 'undefined') return 0;
  const state = window.history.state as HistoryNavState | null;
  return typeof state?.__navIdx === 'number' ? state.__navIdx : 0;
}

export function ensureInitialNavIndex(): void {
  if (typeof window === 'undefined') return;
  const state = window.history.state as HistoryNavState | null;
  if (!state || typeof state.__navIdx !== 'number') {
    window.history.replaceState({ ...(state || {}), __navIdx: 0 }, '');
  }
}

export function buildUrl(
  pathname: string,
  params?: Record<string, string | null | undefined>
): string {
  const sp = new URLSearchParams();
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== null && v !== undefined && v !== '') {
        sp.set(k, v);
      }
    }
  }
  const qs = sp.toString();
  return `${pathname}${qs ? `?${qs}` : ''}`;
}

export function navigateWithHistory(options: {
  pathname?: string;
  params?: Record<string, string | null | undefined>;
  replace?: boolean;
}): boolean {
  if (typeof window === 'undefined') return false;
  ensureInitialNavIndex();

  const targetPath = options.pathname ?? window.location.pathname;
  const targetUrl = buildUrl(targetPath, options.params);
  const currentUrl = `${window.location.pathname}${window.location.search}`;

  if (targetUrl === currentUrl) {
    return false;
  }

  if (options.replace) {
    window.history.replaceState(window.history.state, '', targetUrl);
  } else {
    const nextIdx = getNavIndex() + 1;
    window.history.pushState({ __navIdx: nextIdx }, '', targetUrl);
  }

  window.dispatchEvent(new CustomEvent(URL_SYNC_EVENT));
  return true;
}
