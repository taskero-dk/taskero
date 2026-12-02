import { isAulaAuthExpiredError } from "./aula/aula-api.ts";
import { buildDemoState } from "./aula/demo-fixtures.ts";
import {
  loadPersistedState,
  parseHydratedState,
  savePersistedStateAsync,
  syncLiveAula,
  todayInCopenhagen,
} from "./aula/sync-engine.ts";
import { nativeBridge, type TaskeroBridge } from "./bridge/native-bridge.ts";
import type { BackgroundSyncReport } from "./types.ts";

async function report(
  res: BackgroundSyncReport,
  bridge: TaskeroBridge,
): Promise<void> {
  try {
    await bridge.reportBackgroundSyncResult?.(res);
  } catch {
    // Ignore bridge teardown errors
  }
}

export async function runHeadlessSync(
  bridge: TaskeroBridge = nativeBridge,
): Promise<void> {
  const todayIso = todayInCopenhagen();
  try {
    const nativeJson = await bridge.readNativeAppState?.();
    const prevState =
      (nativeJson ? parseHydratedState(nativeJson) : null) ??
      (typeof localStorage !== "undefined"
        ? loadPersistedState()
        : buildDemoState(todayIso));

    const checkedIds = await bridge.consumeNativeCheckedIds();
    const mergedPrev =
      checkedIds.length > 0
        ? {
            ...prevState,
            checkedActionIds: [
              ...new Set([...prevState.checkedActionIds, ...checkedIds]),
            ],
          }
        : prevState;
    if (checkedIds.length > 0) {
      await savePersistedStateAsync(mergedPrev, bridge);
    }

    const session = await bridge.getAulaSessionStatus();
    if (!session.connected) {
      await report({ ok: false, status: "auth_expired" }, bridge);
      return;
    }

    const next = await syncLiveAula(mergedPrev, bridge, todayIso, {
      isBackground: true,
    });

    await report(
      {
        ok: true,
        status: "synced",
        cacheHits: next.diagnostics.cacheHits,
        cacheMisses: next.diagnostics.cacheMisses,
        llmUsed:
          next.diagnostics.cacheMisses > 0 &&
          next.diagnostics.aiEngine.startsWith("Lokal")
            ? 1
            : 0,
      },
      bridge,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await report(
      {
        ok: false,
        status: isAulaAuthExpiredError(err) ? "auth_expired" : "error",
        error: msg,
      },
      bridge,
    );
  }
}

if (
  typeof document !== "undefined" &&
  !(typeof process !== "undefined" && process.env?.VITEST)
) {
  void runHeadlessSync();
}
