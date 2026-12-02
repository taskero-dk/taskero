import { describe, expect, it } from "vitest";
import {
  discoverAndBootstrapAula,
  isAulaAuthExpiredError,
} from "../src/aula/aula-api.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-26";

describe("taskero-mobile real Aula sync engine", () => {
  it("auto-bumps API v25->v26 on 410, reads all 4 channels silently, caches hashes, and notifies", async () => {
    const { bridge, requests, notifications, widgetPayloads } =
      createFakeAulaBridge();
    const initial = buildDemoState(TODAY);

    const synced = await syncLiveAula(initial, bridge, TODAY);
    expect(synced.mode).toBe("live");
    expect(synced.session.lastApiVersion).toBe(26);
    expect(synced.children.map((c) => c.firstName)).toEqual(["Emil", "Freja"]);

    // Never sends Authorization header directly to www.aula.dk/api/v* & never marks messages read
    const coreAulaRequests = requests.filter((r) =>
      r.url.startsWith("https://www.aula.dk/api/"),
    );
    expect(
      coreAulaRequests.every(
        (r) => !r.headers?.Authorization && !r.headers?.authorization,
      ),
    ).toBe(true);
    expect(requests.some((r) => r.url.includes("markThreadAsRead"))).toBe(
      false,
    );

    // EasyIQ + Docendo providers detected; Docendo used "Baerer" scheme
    expect(synced.diagnostics.providers).toEqual(["EasyIQ", "Docendo"]);
    const docendoReq = requests.find((r) => r.url.includes("app.docendo.dk"));
    expect(docendoReq?.headers?.authorization?.startsWith("Baerer ")).toBe(
      true,
    );

    // Booked vs unbooked meetings + vacation registration + classmate birthday + PDF MobilePay
    expect(synced.meetings.find((m) => m.childName === "Emil")?.booked).toBe(
      true,
    );
    expect(synced.meetings.find((m) => m.childName === "Freja")?.booked).toBe(
      false,
    );
    expect(
      synced.actions.some(
        (a) => /Book Skole-hjem/i.test(a.title) && a.child === "Freja",
      ),
    ).toBe(true);
    expect(
      synced.actions.some((a) => /Ferie-registrering/i.test(a.title)),
    ).toBe(true);
    expect(
      synced.actions.some(
        (a) => a.mobilePayBox === "9876XY" && a.amountDkk === 150,
      ),
    ).toBe(true);

    // Sensitive 403 thread gracefully handled without breaking sync
    expect(synced.threads[0]?.isSensitive403).toBe(true);

    // Timetable fallback: Emil cancelled idræt ("Ingen idræt"), Freja kept "Husk idrætstøj (fra skema)"
    expect(
      synced.actions.some(
        (a) => a.source === "timetable" && a.child === "Freja",
      ),
    ).toBe(true);
    expect(
      synced.actions.some(
        (a) => a.source === "timetable" && a.child === "Emil",
      ),
    ).toBe(false);

    // Notifications and widget updated
    expect(notifications.length).toBeGreaterThanOrEqual(1);
    expect(widgetPayloads.length).toBeGreaterThanOrEqual(1);

    // Second sync hits chunk hash cache
    const resynced = await syncLiveAula(synced, bridge, TODAY);
    expect(resynced.diagnostics.cacheHits).toBeGreaterThan(0);
    expect(resynced.diagnostics.cacheMisses).toBe(0);
  });

  it("throws AulaAuthExpiredError on HTTP 401/403 so UI surfaces MitID re-login only when needed", async () => {
    const { bridge } = createFakeAulaBridge();
    const expiredBridge = {
      ...bridge,
      aulaHttpRequest: async () => ({ status: 401, body: "" }),
    };

    let caught: unknown = null;
    try {
      await discoverAndBootstrapAula(expiredBridge, 25);
    } catch (err) {
      caught = err;
    }
    expect(isAulaAuthExpiredError(caught)).toBe(true);
  });

  it("degrades gracefully on transient groups.getGroupsByContext failure while preserving 401 expiry detection", async () => {
    const { bridge } = createFakeAulaBridge();
    const transientGroupBridge = {
      ...bridge,
      aulaHttpRequest: async (
        req: Parameters<typeof bridge.aulaHttpRequest>[0],
      ) => {
        if (req.url.includes("method=groups.getGroupsByContext")) {
          return { status: 503, body: "Service Unavailable" };
        }
        return bridge.aulaHttpRequest(req);
      },
    };
    const bootstrapped = await discoverAndBootstrapAula(
      transientGroupBridge,
      25,
    );
    expect(bootstrapped.children.map((c) => c.firstName)).toEqual([
      "Emil",
      "Freja",
    ]);
    expect(
      bootstrapped.children.every((c) => (c.groupIds ?? []).length === 0),
    ).toBe(true);

    const expiredGroupBridge = {
      ...bridge,
      aulaHttpRequest: async (
        req: Parameters<typeof bridge.aulaHttpRequest>[0],
      ) => {
        if (req.url.includes("method=groups.getGroupsByContext")) {
          return { status: 401, body: "" };
        }
        return bridge.aulaHttpRequest(req);
      },
    };
    await expect(
      discoverAndBootstrapAula(expiredGroupBridge, 25),
    ).rejects.toThrow(/sessionen er udløbet/i);
  });
});
