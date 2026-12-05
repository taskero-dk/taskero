export interface AulaClearCacheContext {
  sessionConnected: boolean;
  reconnectMitId: () => void;
}

let activeContext: AulaClearCacheContext | null = null;

export function setAulaClearCacheContext(
  next: AulaClearCacheContext | null,
): void {
  activeContext = next;
}

export function getAulaClearCacheContext(): AulaClearCacheContext | null {
  return activeContext;
}
