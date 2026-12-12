import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaChild, UgeplanDocument } from "../types.ts";
import { shouldSkipEasyWidgetForChild } from "./aula-bootstrap-helpers.ts";
import { makeUgeplanDoc } from "./weekplan-resilience.ts";
import type { fetchEasyIqForChild } from "./widget-easyiq-docendo.ts";

export const PRIMARY_EASYIQ_WIDGETS = ["0142", "00142", "0001"] as const;
export const HOMEWORK_EASYIQ_WIDGET_ID = "0128";
export const EASYIQ_WIDGETS = [
  ...PRIMARY_EASYIQ_WIDGETS,
  HOMEWORK_EASYIQ_WIDGET_ID,
];
export const EASYIQ_ASSIGNMENTS_PROVIDER = "EasyIQ Opgaver";

function stripPrimaryDuplicateSections(
  primary: UgeplanDocument,
  secondary: UgeplanDocument,
  child: AulaChild,
): UgeplanDocument | null {
  const seen = new Set(
    primary.sections.map((s) => `${s.heading.trim()}\n${s.body.trim()}`),
  );
  const filtered = secondary.sections.filter(
    (s) => !seen.has(`${s.heading.trim()}\n${s.body.trim()}`),
  );
  if (filtered.length === 0) return null;
  if (
    filtered.length === secondary.sections.length &&
    secondary.provider === EASYIQ_ASSIGNMENTS_PROVIDER
  ) {
    return secondary;
  }
  return makeUgeplanDoc({
    child,
    weekKey: secondary.weekKey,
    isoWeek: secondary.isoWeek,
    provider: EASYIQ_ASSIGNMENTS_PROVIDER,
    sections: filtered,
  });
}

/** Fetches primary EasyIQ weekplan (0142/00142/0001) and 0128 assignments in parallel per child. */
export async function fetchDualEasyIqWeekplans(params: {
  easyBridge: TaskeroBridge;
  widgets: Record<string, string>;
  widgetInstitutions?: Record<string, string[]>;
  guardianUserId: string;
  institutionCodes: string[];
  children: AulaChild[];
  easyChildren: AulaChild[];
  weeks: Array<{ key: "denne_uge" | "naeste_uge"; iso: string }>;
  getEasyJwt: (widgetId: string) => Promise<string | null>;
  refreshEasyJwt: (widgetId: string) => Promise<string | null>;
  fetchEasyIqForChild: typeof fetchEasyIqForChild;
  easyPendingWarnings: string[];
  assignmentsPendingWarnings: string[];
}): Promise<{
  docs: UgeplanDocument[];
  easyCount: number;
  easyAnyRouteSucceeded: boolean;
}> {
  const primaryIds = PRIMARY_EASYIQ_WIDGETS.filter((w) => w in params.widgets);
  const has0128 = HOMEWORK_EASYIQ_WIDGET_ID in params.widgets;
  const docs: UgeplanDocument[] = [];
  if (
    (primaryIds.length === 0 && !has0128) ||
    params.easyChildren.length === 0
  ) {
    return { docs, easyCount: 0, easyAnyRouteSucceeded: false };
  }

  let primaryCount = 0;
  let assignmentsCount = 0;
  let primaryAnyRouteSucceeded = false;
  let assignmentsAnyRouteSucceeded = false;
  const skippedWidgetChildPairs = new Set<string>();
  const skippedWidgetInstPairs = new Set<string>();
  const workingWidgetByChild = new Map<string, string>();
  const workingWidgetByInst = new Map<string, string>();

  for (const w of params.weeks) {
    let primarySaw401 = false;
    let assignmentsSaw401 = false;
    const weekPrimaryDocs = new Map<string, UgeplanDocument>();
    const weekAssignDocs = new Map<
      string,
      { child: AulaChild; doc: UgeplanDocument }
    >();

    const runPass = async (
      child: AulaChild,
      widgetId: string,
      easyJwt: string,
      isAssignments: boolean,
    ) => {
      const pairKey = `${widgetId}|${child.id}`;
      let callRouteSucceeded = false;
      const warnBucket =
        isAssignments && primaryIds.length > 0
          ? params.assignmentsPendingWarnings
          : params.easyPendingWarnings;
      const doc = await params.fetchEasyIqForChild({
        bridge: params.easyBridge,
        jwt: easyJwt,
        widgetId,
        guardianUserId: params.guardianUserId,
        institutionCodes: params.institutionCodes,
        children: params.children,
        child,
        isoWeek: w.iso,
        weekKey: w.key,
        provider:
          isAssignments && primaryIds.length > 0
            ? EASYIQ_ASSIGNMENTS_PROVIDER
            : "EasyIQ",
        isAssignmentsWidget: isAssignments,
        refreshJwt: () => params.refreshEasyJwt(widgetId),
        refreshOnExpiredOnly: true,
        onEasyIqOutcome: (info) => {
          callRouteSucceeded = info.routeSucceeded || info.docSucceeded;
          const saw401 = info.warnings.some((m) =>
            m.startsWith("EasyIQ: auth HTTP 401"),
          );
          if (!isAssignments) {
            if (callRouteSucceeded) {
              primaryAnyRouteSucceeded = true;
              if (w.key === "denne_uge") {
                workingWidgetByChild.set(child.id, widgetId);
                if (child.institutionCode) {
                  workingWidgetByInst.set(child.institutionCode, widgetId);
                }
              }
            }
            if (w.key === "denne_uge" && info.probeFailed401And404) {
              skippedWidgetChildPairs.add(pairKey);
              if (child.institutionCode) {
                skippedWidgetInstPairs.add(
                  `${widgetId}|${child.institutionCode}`,
                );
              }
            }
            if (saw401) primarySaw401 = true;
          } else {
            if (callRouteSucceeded) assignmentsAnyRouteSucceeded = true;
            if (w.key === "denne_uge" && info.probeFailed401And404) {
              skippedWidgetChildPairs.add(pairKey);
              if (primaryIds.length === 0 && child.institutionCode) {
                skippedWidgetInstPairs.add(
                  `${widgetId}|${child.institutionCode}`,
                );
              }
            }
            if (saw401) assignmentsSaw401 = true;
          }
          for (const msg of info.warnings) warnBucket.push(msg);
        },
      });
      return { doc, callRouteSucceeded };
    };

    for (const child of params.easyChildren) {
      const runPrimary = async () => {
        for (const widgetId of primaryIds) {
          if (
            shouldSkipEasyWidgetForChild({
              widgetId,
              child,
              weekKey: w.key,
              widgetInstitutions: params.widgetInstitutions,
              skippedWidgetChildPairs,
              skippedWidgetInstPairs,
              workingWidgetByInst,
            })
          ) {
            continue;
          }
          const jwt = await params.getEasyJwt(widgetId);
          if (!jwt) continue;
          const { doc, callRouteSucceeded } = await runPass(
            child,
            widgetId,
            jwt,
            false,
          );
          if (doc) {
            weekPrimaryDocs.set(child.id, doc);
            primaryCount += 1;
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
      };

      const run0128 = async () => {
        if (!has0128) return;
        if (
          shouldSkipEasyWidgetForChild({
            widgetId: HOMEWORK_EASYIQ_WIDGET_ID,
            child,
            weekKey: w.key,
            widgetInstitutions: params.widgetInstitutions,
            skippedWidgetChildPairs,
            skippedWidgetInstPairs,
            workingWidgetByInst,
            ignoreWorkingInstPin: primaryIds.length > 0,
          })
        ) {
          return;
        }
        const jwt = await params.getEasyJwt(HOMEWORK_EASYIQ_WIDGET_ID);
        if (!jwt) return;
        const { doc } = await runPass(
          child,
          HOMEWORK_EASYIQ_WIDGET_ID,
          jwt,
          true,
        );
        if (doc) {
          weekAssignDocs.set(child.id, { child, doc });
          assignmentsCount += 1;
        }
      };

      await Promise.all([runPrimary(), run0128()]);
      if (
        w.key === "denne_uge" &&
        has0128 &&
        child.institutionCode &&
        skippedWidgetChildPairs.has(
          `${HOMEWORK_EASYIQ_WIDGET_ID}|${child.id}`,
        ) &&
        primaryIds.every((pid) =>
          skippedWidgetInstPairs.has(`${pid}|${child.institutionCode}`),
        )
      ) {
        skippedWidgetInstPairs.add(
          `${HOMEWORK_EASYIQ_WIDGET_ID}|${child.institutionCode}`,
        );
      }
    }

    if (
      w.key === "denne_uge" &&
      primaryCount + assignmentsCount === 0 &&
      !primaryAnyRouteSucceeded &&
      !assignmentsAnyRouteSucceeded &&
      (primarySaw401 || assignmentsSaw401)
    ) {
      const rescueIds = [
        ...primaryIds,
        ...(has0128 ? [HOMEWORK_EASYIQ_WIDGET_ID] : []),
      ];
      const prevJwts = new Map<string, string | null>();
      const rescuedPrimary = new Set<string>();
      for (const wid of rescueIds)
        prevJwts.set(wid, await params.getEasyJwt(wid));
      for (const wid of rescueIds) {
        const prev = prevJwts.get(wid);
        const fresh = await params.refreshEasyJwt(wid);
        if (!fresh || fresh === prev) continue;
        const is0128 = wid === HOMEWORK_EASYIQ_WIDGET_ID;
        for (const child of params.easyChildren) {
          if (!is0128 && rescuedPrimary.has(child.id)) continue;
          if (is0128 && weekAssignDocs.has(child.id)) continue;
          const allowed = params.widgetInstitutions?.[wid];
          if (
            allowed?.length &&
            child.institutionCode &&
            !allowed.includes(child.institutionCode)
          ) {
            continue;
          }
          skippedWidgetChildPairs.delete(`${wid}|${child.id}`);
          if (child.institutionCode) {
            skippedWidgetInstPairs.delete(`${wid}|${child.institutionCode}`);
          }
          const { doc } = await runPass(child, wid, fresh, is0128);
          if (doc) {
            if (!is0128) {
              rescuedPrimary.add(child.id);
              weekPrimaryDocs.set(child.id, doc);
              primaryCount += 1;
            } else {
              weekAssignDocs.set(child.id, { child, doc });
              assignmentsCount += 1;
            }
          }
        }
      }
    }

    for (const pDoc of weekPrimaryDocs.values()) docs.push(pDoc);
    for (const { child, doc } of weekAssignDocs.values()) {
      const pDoc = weekPrimaryDocs.get(child.id);
      const primaryWorked =
        Boolean(pDoc) ||
        workingWidgetByChild.has(child.id) ||
        (child.institutionCode
          ? workingWidgetByInst.has(child.institutionCode)
          : false);
      if (pDoc) {
        const deduped = stripPrimaryDuplicateSections(pDoc, doc, child);
        if (deduped) docs.push(deduped);
        else assignmentsCount -= 1;
      } else if (!primaryWorked && doc.provider !== "EasyIQ") {
        const retagged = makeUgeplanDoc({
          child,
          weekKey: w.key,
          isoWeek: w.iso,
          provider: "EasyIQ",
          sections: doc.sections,
        });
        if (retagged) docs.push(retagged);
      } else {
        docs.push(doc);
      }
    }
  }

  if (
    primaryCount === 0 &&
    !primaryAnyRouteSucceeded &&
    params.assignmentsPendingWarnings.length > 0
  ) {
    params.easyPendingWarnings.push(...params.assignmentsPendingWarnings);
  }
  return {
    docs,
    easyCount: docs.length,
    easyAnyRouteSucceeded:
      primaryAnyRouteSucceeded || assignmentsAnyRouteSucceeded,
  };
}
