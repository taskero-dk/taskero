import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaChild, UgeplanDocument } from "../types.ts";
import {
  createProviderDiagnosticsCollector,
  isExpectedEasyIqProbeWarning,
} from "./provider-diagnostics.ts";
import type { ProviderDiagnostics, ProviderName } from "./telemetry-types.ts";
import { fetchWidgetJwtWithWarning } from "./weekplan-resilience.ts";
import { fetchDocendo, fetchEasyIqForChild } from "./widget-easyiq-docendo.ts";
import {
  fetchMeebook,
  fetchMinUddannelse,
  fetchSystematicMomo,
} from "./widget-mu-meebook-momo.ts";

const MU_UGE_WIDGETS = ["0029", "0023"];
const MU_OPG_WIDGETS = ["0030", "0023"];
const EASYIQ_WIDGETS = ["0142", "00142", "0001", "0128"];

function isEasyTokenProbeWarning(warning: string): boolean {
  return /^EasyIQ: token HTTP (?:401|404)$/.test(warning.trim());
}

export async function fetchWidgetJwt(
  bridge: TaskeroBridge,
  apiUrl: string,
  widgetId: string,
): Promise<string | null> {
  return fetchWidgetJwtWithWarning({
    bridge,
    apiUrl,
    widgetId,
    providerLabel: widgetId,
  });
}

export async function fetchAllProviderWeekplans(params: {
  bridge: TaskeroBridge;
  apiUrl: string;
  widgets: Record<string, string>;
  guardianUserId: string;
  institutionCodes: string[];
  children: AulaChild[];
  thisWeek: string;
  nextWeek: string;
}): Promise<{
  docs: UgeplanDocument[];
  providers: string[];
  warnings: string[];
  providerDiagnostics: ProviderDiagnostics;
}> {
  const docs: UgeplanDocument[] = [];
  const providers = new Set<string>();
  const warnings = new Set<string>();
  const collector = createProviderDiagnosticsCollector(params.widgets);

  const addWarning = (provider: ProviderName, warning: string) => {
    collector.recordWarning(provider, warning);
    warnings.add(warning);
  };
  const weeks: Array<{ key: "denne_uge" | "naeste_uge"; iso: string }> = [
    { key: "denne_uge", iso: params.thisWeek },
    { key: "naeste_uge", iso: params.nextWeek },
  ];

  const easyIqIds = EASYIQ_WIDGETS.filter((w) => w in params.widgets);
  const muUgeId = MU_UGE_WIDGETS.find((w) => w in params.widgets);
  const muOpgId = MU_OPG_WIDGETS.find((w) => w in params.widgets);
  const hasDocendo = "0057" in params.widgets;
  const hasMeebook = "0004" in params.widgets;
  const hasMomo = "0062" in params.widgets;

  const easyBridge = collector.wrapBridge(params.bridge, "EasyIQ");
  const muBridge = collector.wrapBridge(params.bridge, "MinUddannelse");
  const docendoBridge = collector.wrapBridge(params.bridge, "Docendo");
  const meebookBridge = collector.wrapBridge(params.bridge, "Meebook");
  const momoBridge = collector.wrapBridge(params.bridge, "Momo");

  let easyCount = 0;
  let muCount = 0;
  let docendoCount = 0;
  let meebookCount = 0;
  let momoCount = 0;
  let easyAnyRouteSucceeded = false;
  const easyPendingWarnings: string[] = [];
  const skippedWidgetChildPairs = new Set<string>();
  const workingWidgetByChild = new Map<string, string>();
  const easyJwtCache = new Map<string, Promise<string | null>>();
  const refreshedEasyWidgets = new Set<string>();

  const getEasyJwt = (widgetId: string): Promise<string | null> => {
    const cached = easyJwtCache.get(widgetId);
    if (cached) return cached;
    const pending = fetchWidgetJwtWithWarning({
      bridge: easyBridge,
      apiUrl: params.apiUrl,
      widgetId,
      providerLabel: "EasyIQ",
      onWarning: (w) => {
        easyPendingWarnings.push(w);
      },
    });
    easyJwtCache.set(widgetId, pending);
    return pending;
  };

  const refreshEasyJwt = async (widgetId: string): Promise<string | null> => {
    if (refreshedEasyWidgets.has(widgetId)) return null;
    refreshedEasyWidgets.add(widgetId);
    easyJwtCache.delete(widgetId);
    const fresh = await fetchWidgetJwtWithWarning({
      bridge: easyBridge,
      apiUrl: params.apiUrl,
      widgetId,
      providerLabel: "EasyIQ",
      onWarning: (w) => {
        easyPendingWarnings.push(w);
      },
    });
    if (fresh) easyJwtCache.set(widgetId, Promise.resolve(fresh));
    return fresh;
  };

  const getJwt = (
    provider: ProviderName,
    providerBridge: TaskeroBridge,
    widgetId: string | undefined,
    providerLabel: string,
  ) =>
    widgetId
      ? fetchWidgetJwtWithWarning({
          bridge: providerBridge,
          apiUrl: params.apiUrl,
          widgetId,
          providerLabel,
          onWarning: (w) => addWarning(provider, w),
        })
      : Promise.resolve(null);

  const [, muUgeJwt, muOpgJwt, docendoJwt, meebookJwt, momoJwt] =
    await Promise.all([
      easyIqIds[0] ? getEasyJwt(easyIqIds[0]) : Promise.resolve(null),
      getJwt("MinUddannelse", muBridge, muUgeId, "MinUddannelse (ugebrev)"),
      getJwt("MinUddannelse", muBridge, muOpgId, "MinUddannelse (opgaver)"),
      getJwt(
        "Docendo",
        docendoBridge,
        hasDocendo ? "0057" : undefined,
        "Docendo",
      ),
      getJwt(
        "Meebook",
        meebookBridge,
        hasMeebook ? "0004" : undefined,
        "Meebook",
      ),
      getJwt("Momo", momoBridge, hasMomo ? "0062" : undefined, "Huskelisten"),
    ]);

  for (const w of weeks) {
    if (easyIqIds.length > 0) {
      let sawEasy401 = false;
      const runEasyIqChildPass = async (
        child: AulaChild,
        widgetId: string,
        easyJwt: string,
      ) => {
        const pairKey = `${widgetId}|${child.id}`;
        let callRouteSucceeded = false;
        const doc = await fetchEasyIqForChild({
          bridge: easyBridge,
          jwt: easyJwt,
          widgetId,
          guardianUserId: params.guardianUserId,
          institutionCodes: params.institutionCodes,
          children: params.children,
          child,
          isoWeek: w.iso,
          weekKey: w.key,
          refreshJwt: () => refreshEasyJwt(widgetId),
          refreshOnExpiredOnly: true,
          onEasyIqOutcome: (info) => {
            callRouteSucceeded = info.routeSucceeded || info.docSucceeded;
            if (callRouteSucceeded) {
              easyAnyRouteSucceeded = true;
              if (w.key === "denne_uge") {
                workingWidgetByChild.set(child.id, widgetId);
              }
            }
            if (w.key === "denne_uge" && info.probeFailed401And404) {
              skippedWidgetChildPairs.add(pairKey);
            }
            if (
              info.warnings.some((m) => m.startsWith("EasyIQ: auth HTTP 401"))
            ) {
              sawEasy401 = true;
            }
            for (const msg of info.warnings) {
              easyPendingWarnings.push(msg);
            }
          },
        });
        return { doc, callRouteSucceeded };
      };

      for (const child of params.children) {
        for (const widgetId of easyIqIds) {
          const pairKey = `${widgetId}|${child.id}`;
          if (w.key === "naeste_uge" && skippedWidgetChildPairs.has(pairKey)) {
            continue;
          }
          const easyJwt = await getEasyJwt(widgetId);
          if (!easyJwt) continue;
          const { doc, callRouteSucceeded } = await runEasyIqChildPass(
            child,
            widgetId,
            easyJwt,
          );
          if (doc) {
            docs.push(doc);
            providers.add(doc.provider);
            easyCount += 1;
            break;
          }
          if (
            w.key === "naeste_uge" &&
            workingWidgetByChild.get(child.id) === widgetId &&
            callRouteSucceeded
          ) {
            break;
          }
        }
      }

      if (
        w.key === "denne_uge" &&
        easyCount === 0 &&
        !easyAnyRouteSucceeded &&
        sawEasy401
      ) {
        const prevJwts = new Map<string, string | null>();
        const rescuedChildren = new Set<string>();
        for (const wid of easyIqIds) prevJwts.set(wid, await getEasyJwt(wid));
        for (const wid of easyIqIds) {
          const prev = prevJwts.get(wid);
          const fresh = await refreshEasyJwt(wid);
          if (!fresh || fresh === prev) continue;
          for (const child of params.children) {
            if (rescuedChildren.has(child.id)) continue;
            skippedWidgetChildPairs.delete(`${wid}|${child.id}`);
            const { doc } = await runEasyIqChildPass(child, wid, fresh);
            if (doc) {
              rescuedChildren.add(child.id);
              docs.push(doc);
              providers.add(doc.provider);
              easyCount += 1;
            }
          }
        }
      }
    }

    if (muUgeJwt || muOpgJwt) {
      const muDocs = await fetchMinUddannelse({
        bridge: muBridge,
        apiUrl: params.apiUrl,
        opgWidgetId: muOpgId ?? null,
        ugeJwt: muUgeJwt,
        opgJwt: muOpgJwt,
        guardianUserId: params.guardianUserId,
        children: params.children,
        isoWeek: w.iso,
        weekKey: w.key,
        onWarning: (msg) => addWarning("MinUddannelse", msg),
      });
      for (const d of muDocs) {
        docs.push(d);
        providers.add(d.provider);
        muCount += 1;
      }
    }

    if (docendoJwt) {
      const docendoDocs = await fetchDocendo({
        bridge: docendoBridge,
        jwt: docendoJwt,
        children: params.children,
        isoWeek: w.iso,
        weekKey: w.key,
        onWarning: (msg) => addWarning("Docendo", msg),
      });
      for (const d of docendoDocs) {
        docs.push(d);
        providers.add(d.provider);
        docendoCount += 1;
      }
    }

    if (meebookJwt) {
      const mbDocs = await fetchMeebook({
        bridge: meebookBridge,
        jwt: meebookJwt,
        guardianUserId: params.guardianUserId,
        institutionCodes: params.institutionCodes,
        children: params.children,
        isoWeek: w.iso,
        weekKey: w.key,
        onWarning: (msg) => addWarning("Meebook", msg),
      });
      for (const d of mbDocs) {
        docs.push(d);
        providers.add(d.provider);
        meebookCount += 1;
      }
    }

    if (momoJwt && w.key === "denne_uge") {
      const momoDocs = await fetchSystematicMomo({
        bridge: momoBridge,
        jwt: momoJwt,
        guardianUserId: params.guardianUserId,
        institutionCodes: params.institutionCodes,
        children: params.children,
        isoWeek: w.iso,
        onWarning: (msg) => addWarning("Momo", msg),
      });
      for (const d of momoDocs) {
        docs.push(d);
        providers.add(d.provider);
        momoCount += 1;
      }
    }
  }

  const easySucceeded = easyCount > 0 || easyAnyRouteSucceeded;
  for (const ew of easyPendingWarnings) {
    if (
      easySucceeded &&
      (isExpectedEasyIqProbeWarning(ew) || isEasyTokenProbeWarning(ew))
    ) {
      continue;
    }
    collector.recordWarning("EasyIQ", ew);
    warnings.add(ew);
  }

  if (easyIqIds.length > 0 && easyCount === 0) {
    addWarning("EasyIQ", "EasyIQ: 0 ugeplaner returneret");
  }
  if ((muUgeId || muOpgId) && muCount === 0) {
    addWarning("MinUddannelse", "MinUddannelse: 0 ugeplaner returneret");
  }
  if (hasDocendo && docendoCount === 0) {
    addWarning("Docendo", "Docendo: 0 ugeplaner returneret");
  }
  if (hasMeebook && meebookCount === 0) {
    addWarning("Meebook", "Meebook: 0 ugeplaner returneret");
  }
  if (hasMomo && momoCount === 0) {
    addWarning("Momo", "Huskelisten: 0 ugeplaner returneret");
  }

  collector.setDocCount("EasyIQ", easyCount);
  collector.setDocCount("MinUddannelse", muCount);
  collector.setDocCount("Docendo", docendoCount);
  collector.setDocCount("Meebook", meebookCount);
  collector.setDocCount("Momo", momoCount);

  return {
    docs,
    providers: [...providers],
    warnings: [...warnings],
    providerDiagnostics: collector.build(),
  };
}
