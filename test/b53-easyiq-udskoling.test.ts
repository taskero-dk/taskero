import { extractHeuristicActions } from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchAllProviderWeekplans } from "../src/aula/aula-widgets.ts";
import {
  extractExplicitHomeworkActions,
  writeShowHomeworkPreference,
} from "../src/aula/homework-extractor.ts";
import { reconcileSkemaAndUgeplan } from "../src/aula/skema-ugeplan-reconciler.ts";
import type {
  HttpBridgeRequest,
  TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import type { AulaChild } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-29";
const g = globalThis as { localStorage?: unknown };
const prevLs = g.localStorage;
afterEach(() => {
  g.localStorage = prevLs;
});

function installStorage() {
  const s = new Map<string, string>();
  g.localStorage = {
    getItem: (k: string) => s.get(k) ?? null,
    setItem: (k: string, v: string) => s.set(k, v),
  };
}
const okJson = (d: unknown) => ({ status: 200, body: JSON.stringify(d) });
const makeJwt = (exp: number) => {
  const b = (o: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b({ alg: "HS256", typ: "JWT" })}.${b({ sub: "g-1", exp })}.sig`;
};
const mkChild = (
  id: string,
  firstName: string,
  institutionCode: string,
  className: string,
): AulaChild => ({
  id,
  userId: `u-${id}`,
  profileId: `p-${id}`,
  name: `${firstName} Test`,
  firstName,
  institutionName: `${institutionCode} Skole`,
  institutionCode,
  className,
  classGroupId: `g-${className}`,
});
const W_0001 = { "0001": "EasyIQ", "0128": "EasyIQ Opgaver" };
const W_0142 = { "0142": "EasyIQ", "0128": "EasyIQ Opgaver" };
type MockRes = { status: number; body: string } | null;

function runDual(p: {
  widgets: Record<string, string>;
  widgetInstitutions?: Record<string, string[]>;
  children: AulaChild[];
  thisWeek?: string;
  nextWeek?: string;
  token?: (wid: string, req: HttpBridgeRequest) => MockRes;
  auth?: (wid: string, child: string, req: HttpBridgeRequest) => MockRes;
  weekPlan?: (req: HttpBridgeRequest) => unknown;
  events?: (req: HttpBridgeRequest) => unknown;
  onProfile?: (req: HttpBridgeRequest) => void;
}) {
  const bridge: TaskeroBridge = {
    ...createFakeAulaBridge().bridge,
    aulaHttpRequest: async (req) => {
      const u = req.url;
      if (u.includes("profiles.getProfilesByLogin")) {
        p.onProfile?.(req);
        return okJson({ data: { profiles: [] } });
      }
      if (u.includes("aulaToken.getAulaToken")) {
        const w = new URL(u).searchParams.get("widgetId") ?? "";
        return p.token?.(w, req) ?? okJson({ data: `jwt-${w}` });
      }
      if (u.includes("/UgeplanWidget?")) return { status: 200, body: "ok" };
      if (u.includes("/AuthenticateAulaUser")) {
        const w = (req.headers?.Authorization ?? "").replace("Bearer jwt-", "");
        return (
          p.auth?.(w, req.headers?.["X-Child"] ?? "", req) ??
          okJson({ loginId: `eiq-${w}` })
        );
      }
      if (u.includes("/Calendar/WeekPlan"))
        return okJson(
          p.weekPlan?.(req) ?? { IsVisible: true, Text: "<p>Ugebrev.</p>" },
        );
      if (u.includes("/Calendar/CalendarGetWeekplanEvents"))
        return okJson(p.events?.(req) ?? []);
      return { status: 404, body: "" };
    },
  };
  return fetchAllProviderWeekplans({
    bridge,
    apiUrl: "https://www.aula.dk/api/v26",
    widgets: p.widgets,
    widgetInstitutions: p.widgetInstitutions,
    guardianUserId: "g-1",
    institutionCodes: [...new Set(p.children.map((c) => c.institutionCode))],
    children: p.children,
    thisWeek: p.thisWeek ?? "2026-W48",
    nextWeek: p.nextWeek ?? "2026-W49",
  });
}

describe("Track 3: Udskoling EasyIQ dual-widget (0001/0142 + 0128)", () => {
  it("fetches 0001 + 0128 in parallel, tags EasyIQ Opgaver, and isolates sibling 401/403", async () => {
    const [emil2a, freja7a, noah8b] = [
      mkChild("101", "Emil", "SC01", "2.A"),
      mkChild("102", "Freja", "SC01", "7.A"),
      mkChild("103", "Noah", "SC02", "8.B"),
    ];
    const authSeen: Array<{ wid: string; child: string; sk: string }> = [];
    const res = await runDual({
      widgets: W_0001,
      children: [emil2a, freja7a, noah8b],
      auth: (wid, child, req) => {
        authSeen.push({ wid, child, sk: req.sessionKey ?? "" });
        if (wid === "0128" && child === emil2a.userId)
          return { status: 401, body: "" };
        if (wid === "0128" && child === noah8b.userId)
          return { status: 403, body: "" };
        return null;
      },
      weekPlan: (req) =>
        req.sessionKey?.includes("easyiq:0128:")
          ? {
              IsVisible: true,
              Assignments: [
                {
                  Subject: "Dansk",
                  Title: "Novelle-analyse",
                  Type: "Aflevering",
                  Deadline: "2026-12-04T15:00:00",
                },
              ],
            }
          : { IsVisible: true, Text: "<p>Tirsdag: Idræt. Husk idrætstøj.</p>" },
    });

    expect([
      res.warnings,
      res.providerDiagnostics.providers.EasyIQ.warnings,
      res.providers.sort(),
    ]).toEqual([[], [], ["EasyIQ", "EasyIQ Opgaver"]]);
    expect(res.docs.filter((d) => d.provider === "EasyIQ")).toHaveLength(6);
    expect(
      res.docs
        .filter((d) => d.provider === "EasyIQ Opgaver")
        .map((d) => `${d.childName}:${d.weekKey}`)
        .sort(),
    ).toEqual(["Freja:denne_uge", "Freja:naeste_uge"]);
    const hitW49 = (child: string) =>
      authSeen.some(
        (a) => a.wid === "0128" && a.child === child && a.sk.includes("W49"),
      );
    expect([hitW49(emil2a.userId), hitW49(freja7a.userId)]).toEqual([
      false,
      true,
    ]);
  });

  it("recovers stale 0128 JWT (01c7f17 + 401 refresh) and preserves scoping + sole-widget fallback", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const [stale, near, fresh] = [
      makeJwt(nowSec - 186_248),
      makeJwt(nowSec + 10),
      makeJwt(nowSec + 3_600),
    ];
    const [childInd, childUdsk] = [
      mkChild("201", "Liva", "IND01", "1.B"),
      mkChild("202", "Sofie", "UDSK01", "8.A"),
    ];
    const [refreshed, seen0128] = [new Set<string>(), new Set<string>()];
    const tokWids: string[] = [];

    const go = (
      widgets: Record<string, string>,
      children: AulaChild[],
      widgetInstitutions?: Record<string, string[]>,
    ) =>
      runDual({
        widgets,
        widgetInstitutions,
        children,
        onProfile: (r) =>
          r.forceRefreshAulaToken &&
          r.sessionKey &&
          refreshed.add(r.sessionKey),
        token: (wid, r) => {
          tokWids.push(wid);
          if (wid !== "0128") return okJson({ data: fresh });
          return okJson({
            data: !r.sessionKey
              ? stale
              : refreshed.has(r.sessionKey)
                ? fresh
                : near,
          });
        },
        auth: (_w, c, r) => {
          if (r.headers?.Authorization?.includes(near))
            return { status: 401, body: "Unauth" };
          if (r.sessionKey?.includes("easyiq:0128:") && c) seen0128.add(c);
          return null;
        },
        weekPlan: (r) =>
          r.sessionKey?.includes("easyiq:0128:")
            ? {
                IsVisible: true,
                Opgaver: [
                  {
                    Subject: "Historie",
                    Title: "Månedsopgave: Vikingetiden",
                    Type: "Aflevering",
                    Deadline: "2026-12-09",
                  },
                ],
              }
            : { IsVisible: true, Text: "<p>Ugebrev.</p>" },
      });

    const instMap = { "0142": ["IND01", "UDSK01"], "0128": ["UDSK01"] };
    const scoped = await go(W_0142, [childInd, childUdsk], instMap);
    expect([scoped.warnings, [...seen0128]]).toEqual([[], [childUdsk.userId]]);
    expect(
      scoped.docs
        .filter((d) => d.provider === "EasyIQ Opgaver")
        .map((d) => d.childId),
    ).toEqual([childUdsk.id, childUdsk.id]);

    tokWids.length = 0;
    const indOnly = await go(W_0142, [childInd], {
      "0142": ["IND01"],
      "0128": ["UDSK01"],
    });
    expect([indOnly.warnings, tokWids.includes("0128")]).toEqual([[], false]);

    const sole0128 = await go({ "0128": "EasyIQ" }, [childUdsk]);
    expect([sole0128.warnings, sole0128.docs.map((d) => d.provider)]).toEqual([
      [],
      ["EasyIQ", "EasyIQ"],
    ]);
  });

  it("suppresses 0128 500 token warnings when 0001 succeeds and strips mirrored sections", async () => {
    const child = mkChild("301", "Laura", "SC01", "6.A");
    const runWith = (failTok: boolean) =>
      runDual({
        widgets: W_0001,
        children: [child],
        thisWeek: "2026-W49",
        nextWeek: "2026-W50",
        token: (wid) =>
          wid === "0128" && failTok ? { status: 500, body: "err" } : null,
        weekPlan: () => ({ IsVisible: true, Text: "<p>Samme ugebrev.</p>" }),
      });
    const [errRes, mirRes] = await Promise.all([runWith(true), runWith(false)]);
    expect([
      errRes.warnings,
      errRes.providerDiagnostics.providers.EasyIQ.warnings,
      errRes.docs.map((d) => d.provider),
      mirRes.docs.map((d) => d.provider),
    ]).toEqual([[], [], ["EasyIQ", "EasyIQ"], ["EasyIQ", "EasyIQ"]]);
  });

  it("promotes dated written assignments via skole-parser while gating routine 0128 homework behind showHomework & avoiding false idræt alerts", async () => {
    installStorage();
    const freja = mkChild("401", "Freja", "UDSK01", "7.A");
    const doneRow = {
      Subject: "Historie",
      Title: "Månedsopgave: Vikingetiden",
      Type: "Aflevering",
      Deadline: "2026-12-02",
      Status: "Afleveret",
      IsDone: true,
      Description: "Afleveres senest 2/12",
    };
    const openRow = {
      Subject: "Dansk",
      Title: "Novelle-analyse",
      Type: "Aflevering",
      Deadline: "2026-12-04T15:00:00",
      Description: "Uploades som PDF.",
    };
    const payload0128 = {
      IsVisible: true,
      Assignments: [openRow, doneRow],
      Homework: [
        {
          Subject: "Matematik",
          Title: "Arbejdsbogen s. 12",
          StartTime: "2026-12-03",
        },
        { Subject: "Matematik", Title: "Matematik s. 12" },
        {
          Subject: "Engelsk",
          Description: "Workbook s. 8 laves på klassen",
          StartTime: "2026-12-03",
        },
      ],
    };
    const isP = (r: HttpBridgeRequest) =>
      Boolean(r.sessionKey?.includes("0001"));
    const res = await runDual({
      widgets: W_0001,
      children: [freja],
      thisWeek: "2026-W49",
      nextWeek: "2026-W50",
      weekPlan: (r) => (isP(r) ? { IsVisible: true, Text: "" } : payload0128),
      events: (r) =>
        isP(r)
          ? []
          : [
              {
                Subject: "Naturfag",
                Title: "Tilmelding til valgfag",
                Deadline: "2026-12-03",
              },
            ],
    });

    const assignDoc = res.docs.find((d) => d.weekKey === "denne_uge");
    expect(assignDoc?.provider).toBe("EasyIQ Opgaver");
    if (!assignDoc) throw new Error("Missing 0128 doc");

    const heuristic = extractHeuristicActions(assignDoc.plainText, {
      today: TODAY,
      child: assignDoc.childName,
      source: "prose",
      weekStartIso: "2026-11-30",
    });
    const has = (q: string) =>
      heuristic.some((a) => a.title.toLowerCase().includes(q));
    expect([
      heuristic.every((a) => a.type === "svarfrist"),
      has("novelle"),
      has("tilmelding"),
      has("vikingetiden"),
      has("arbejdsbogen"),
      has("matematik s. 12"),
    ]).toEqual([true, true, true, false, false, false]);

    const hw = extractExplicitHomeworkActions({
      ugeplaner: [assignDoc],
      todayIso: TODAY,
    });
    const noop = vi.fn();
    const props = {
      todayIso: TODAY,
      actions: heuristic,
      checkedIds: [],
      presence: [],
      ugeplaner: [assignDoc],
      defaultShowAll: true,
      lunchMenus: [],
      selectedChild: "ALL",
      showTomorrow: true,
      copiedBox: null,
      onToggleChecked: noop,
      onCopyMobilePay: noop,
      onOpenUrl: noop,
      onOpenIntake: noop,
    };
    writeShowHomeworkPreference(false);
    const htmlOff = renderToString(h(OverblikTab, props));
    writeShowHomeworkPreference(true);
    const htmlOn = renderToString(h(OverblikTab, props));
    const rec = reconcileSkemaAndUgeplan({
      todayIso: TODAY,
      calendarLessons: [
        { child: "Freja", date: "2026-12-01", subject: "Idræt" },
      ],
      weekPlanDocs: [assignDoc],
      extractedActions: heuristic,
      actionSourceMap: {},
      actionProducedBy: {},
    });
    expect([
      hw.length,
      hw[0]?.date,
      hw[0]?.title.includes("Arbejdsbogen s. 12"),
      htmlOff.includes("Arbejdsbogen s. 12"),
      htmlOff.includes("Novelle-analyse"),
      htmlOn.includes("Arbejdsbogen s. 12"),
      rec.silentPeAlerts.some((a) => /idræt/i.test(a.title)),
    ]).toEqual([1, "2026-12-03", true, false, true, true, false]);
  }, 20_000);
});
