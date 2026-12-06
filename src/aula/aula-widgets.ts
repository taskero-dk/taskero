import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaChild, UgeplanDocument } from "../types.ts";
import {
  createEasyJwtManager,
  filterChildrenForWidgets,
  finalizeWidgetSyncDiagnostics,
  scopeInstCodes,
} from "./aula-bootstrap-helpers.ts";
import {
  EASYIQ_WIDGETS,
  fetchDualEasyIqWeekplans,
  HOMEWORK_EASYIQ_WIDGET_ID,
  PRIMARY_EASYIQ_WIDGETS,
} from "./easyiq-udskoling.ts";
import { createProviderDiagnosticsCollector } from "./provider-diagnostics.ts";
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
  widgetInstitutions?: Record<string, string[]>;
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
  const assignmentsPendingWarnings: string[] = [];
  const primaryEasyIds = PRIMARY_EASYIQ_WIDGETS.filter(
    (w) => w in params.widgets,
  );
  const hasAssignmentsEasy = HOMEWORK_EASYIQ_WIDGET_ID in params.widgets;
  const scopeKids = (wids: Array<string | undefined>) =>
    filterChildrenForWidgets(wids, params.children, params.widgetInstitutions);
  const easyChildren = scopeKids(easyIqIds);
  const muChildren = scopeKids([muUgeId, muOpgId]);
  const docendoChildren = scopeKids(["0057"]);
  const meebookChildren = scopeKids(["0004"]);
  const momoChildren = scopeKids(["0062"]);
  const { getEasyJwt, refreshEasyJwt } = createEasyJwtManager({
    easyBridge,
    apiUrl: params.apiUrl,
    onWarning: (w, widgetId) => {
      if (widgetId === HOMEWORK_EASYIQ_WIDGET_ID && primaryEasyIds.length > 0) {
        assignmentsPendingWarnings.push(w);
      } else {
        easyPendingWarnings.push(w);
      }
    },
  });

  const getJwt = (
    provider: ProviderName,
    providerBridge: TaskeroBridge,
    widgetId: string | undefined,
    providerLabel: string,
    hasKids = true,
  ) =>
    widgetId && hasKids
      ? fetchWidgetJwtWithWarning({
          bridge: providerBridge,
          apiUrl: params.apiUrl,
          widgetId,
          providerLabel,
          onWarning: (w) => addWarning(provider, w),
        })
      : Promise.resolve(null);

  const prefetchAssignments =
    hasAssignmentsEasy &&
    primaryEasyIds.length > 0 &&
    scopeKids([HOMEWORK_EASYIQ_WIDGET_ID]).length > 0;
  const [, , muUgeJwt, muOpgJwt, docendoJwt, meebookJwt, momoJwt] =
    await Promise.all([
      easyChildren.length > 0 && easyIqIds[0]
        ? getEasyJwt(easyIqIds[0])
        : Promise.resolve(null),
      prefetchAssignments
        ? getEasyJwt(HOMEWORK_EASYIQ_WIDGET_ID)
        : Promise.resolve(null),
      getJwt(
        "MinUddannelse",
        muBridge,
        muUgeId,
        "MinUddannelse (ugebrev)",
        muChildren.length > 0,
      ),
      getJwt(
        "MinUddannelse",
        muBridge,
        muOpgId,
        "MinUddannelse (opgaver)",
        muChildren.length > 0,
      ),
      getJwt(
        "Docendo",
        docendoBridge,
        hasDocendo ? "0057" : undefined,
        "Docendo",
        docendoChildren.length > 0,
      ),
      getJwt(
        "Meebook",
        meebookBridge,
        hasMeebook ? "0004" : undefined,
        "Meebook",
        meebookChildren.length > 0,
      ),
      getJwt(
        "Momo",
        momoBridge,
        hasMomo ? "0062" : undefined,
        "Huskelisten",
        momoChildren.length > 0,
      ),
    ]);

  if (easyIqIds.length > 0 && easyChildren.length > 0) {
    const easyRes = await fetchDualEasyIqWeekplans({
      easyBridge,
      widgets: params.widgets,
      widgetInstitutions: params.widgetInstitutions,
      guardianUserId: params.guardianUserId,
      institutionCodes: params.institutionCodes,
      children: params.children,
      easyChildren,
      weeks,
      getEasyJwt,
      refreshEasyJwt,
      fetchEasyIqForChild,
      easyPendingWarnings,
      assignmentsPendingWarnings,
    });
    for (const d of easyRes.docs) {
      docs.push(d);
      providers.add(d.provider);
    }
    easyCount = easyRes.easyCount;
    easyAnyRouteSucceeded = easyRes.easyAnyRouteSucceeded;
  }

  for (const w of weeks) {
    if ((muUgeJwt || muOpgJwt) && muChildren.length > 0) {
      const muDocs = await fetchMinUddannelse({
        bridge: muBridge,
        apiUrl: params.apiUrl,
        opgWidgetId: muOpgId ?? null,
        ugeJwt: muUgeJwt,
        opgJwt: muOpgJwt,
        guardianUserId: params.guardianUserId,
        children: muChildren,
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

    if (docendoJwt && docendoChildren.length > 0) {
      const docendoDocs = await fetchDocendo({
        bridge: docendoBridge,
        jwt: docendoJwt,
        children: docendoChildren,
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

    if (meebookJwt && meebookChildren.length > 0) {
      const mbDocs = await fetchMeebook({
        bridge: meebookBridge,
        jwt: meebookJwt,
        guardianUserId: params.guardianUserId,
        institutionCodes: scopeInstCodes(
          meebookChildren,
          params.institutionCodes,
        ),
        children: meebookChildren,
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

    if (momoJwt && momoChildren.length > 0 && w.key === "denne_uge") {
      const momoDocs = await fetchSystematicMomo({
        bridge: momoBridge,
        jwt: momoJwt,
        guardianUserId: params.guardianUserId,
        institutionCodes: scopeInstCodes(momoChildren, params.institutionCodes),
        children: momoChildren,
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

  const providerDiagnostics = finalizeWidgetSyncDiagnostics({
    collector,
    warnings,
    addWarning,
    easyPendingWarnings,
    easySucceeded: easyCount > 0 || easyAnyRouteSucceeded,
    counts: { easyCount, muCount, docendoCount, meebookCount, momoCount },
    flags: {
      hasEasy: easyIqIds.length > 0 && easyChildren.length > 0,
      hasMu: Boolean(muUgeId || muOpgId) && muChildren.length > 0,
      hasDocendo: hasDocendo && docendoChildren.length > 0,
      hasMeebook: hasMeebook && meebookChildren.length > 0,
      hasMomo: hasMomo && momoChildren.length > 0,
    },
  });

  return {
    docs,
    providers: [...providers],
    warnings: [...warnings],
    providerDiagnostics,
  };
}
