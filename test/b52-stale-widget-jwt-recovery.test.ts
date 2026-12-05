import { readFileSync } from "node:fs";
import { join } from "node:path";
import { extractHeuristicActions } from "skole-parser";
import { describe, expect, it, vi } from "vitest";
import { createEasyJwtManager } from "../src/aula/aula-bootstrap-helpers.ts";
import { buildChunkCacheKey } from "../src/aula/chunk-cache-helpers.ts";
import { extractSchoolDayHighlights } from "../src/aula/school-highlights.ts";
import { fetchWidgetJwtWithWarning } from "../src/aula/weekplan-resilience.ts";
import type { HttpBridgeRequest } from "../src/bridge/bridge-types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const MOBILE_ROOT = join(import.meta.dirname, "..");

function makeJwt(expSec: number, sub = "guardian-1"): string {
  const b64 = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub, exp: expSec })}.sig`;
}

describe("Stale Aula widget JWT self-healing (Build 51 EasyIQ ttl=-186248s)", () => {
  it("recovers via isolated sessionKey + profiles.getProfilesByLogin without OAuth refresh when only cookie jar was stale", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const staleJwt = makeJwt(nowSec - 186_248);
    const freshJwt = makeJwt(nowSec + 3_600);
    const calls: HttpBridgeRequest[] = [];
    const { bridge } = createFakeAulaBridge();
    bridge.aulaHttpRequest = vi.fn(async (req: HttpBridgeRequest) => {
      calls.push(req);
      if (req.url.includes("method=profiles.getProfilesByLogin")) {
        return {
          status: 200,
          body: JSON.stringify({ data: { profiles: [] } }),
        };
      }
      if (req.url.includes("method=aulaToken.getAulaToken")) {
        return {
          status: 200,
          body: JSON.stringify({ data: req.sessionKey ? freshJwt : staleJwt }),
        };
      }
      return { status: 404, body: "{}" };
    });

    const warnings: string[] = [];
    const token = await fetchWidgetJwtWithWarning({
      bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      widgetId: "0142",
      providerLabel: "EasyIQ",
      onWarning: (w) => warnings.push(w),
    });

    expect(token).toBe(freshJwt);
    expect(warnings).toHaveLength(0);
    expect(calls).toHaveLength(3);
    expect(calls[0]?.sessionKey).toBeUndefined();
    expect(calls[1]?.url).toContain("method=profiles.getProfilesByLogin");
    expect(calls[1]?.sessionKey).toMatch(/^aula-jwt-fresh:0142:/);
    expect(calls[1]?.forceRefreshAulaToken).toBeUndefined();
    expect(calls[2]?.sessionKey).toBe(calls[1]?.sessionKey);
  });

  it("escalates to forceRefreshAulaToken when both default and unforced fresh cookie jars return expired widget JWT", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const staleJwt = makeJwt(nowSec - 186_248);
    const oauthJwt = makeJwt(nowSec + 3_600);
    const calls: HttpBridgeRequest[] = [];
    const refreshedSessions = new Set<string>();
    const { bridge } = createFakeAulaBridge();
    bridge.aulaHttpRequest = vi.fn(async (req: HttpBridgeRequest) => {
      calls.push(req);
      if (req.url.includes("method=profiles.getProfilesByLogin")) {
        if (req.forceRefreshAulaToken && req.sessionKey) {
          refreshedSessions.add(req.sessionKey);
        }
        return {
          status: 200,
          body: JSON.stringify({ data: { profiles: [] } }),
        };
      }
      if (req.url.includes("method=aulaToken.getAulaToken")) {
        const ok = Boolean(
          req.sessionKey && refreshedSessions.has(req.sessionKey),
        );
        return {
          status: 200,
          body: JSON.stringify({ data: ok ? oauthJwt : staleJwt }),
        };
      }
      return { status: 404, body: "{}" };
    });

    const token = await fetchWidgetJwtWithWarning({
      bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      widgetId: "0128",
      providerLabel: "EasyIQ",
    });

    expect(token).toBe(oauthJwt);
    expect(calls).toHaveLength(5);
    expect(calls[3]?.url).toContain("method=profiles.getProfilesByLogin");
    expect(calls[3]?.sessionKey).toMatch(/^aula-jwt-oauth:0128:/);
    expect(calls[3]?.forceRefreshAulaToken).toBe(true);
    expect(calls[4]?.sessionKey).toBe(calls[3]?.sessionKey);
    expect(calls[4]?.forceRefreshAulaToken).toBeUndefined();
  });

  it("forces fresh OAuth session rotation in createEasyJwtManager.refreshEasyJwt", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const freshJwt = makeJwt(nowSec + 3_600);
    const calls: HttpBridgeRequest[] = [];
    const { bridge } = createFakeAulaBridge();
    bridge.aulaHttpRequest = vi.fn(async (req: HttpBridgeRequest) => {
      calls.push(req);
      if (req.url.includes("method=profiles.getProfilesByLogin")) {
        return { status: 200, body: "{}" };
      }
      return { status: 200, body: JSON.stringify({ data: freshJwt }) };
    });

    const mgr = createEasyJwtManager({
      easyBridge: bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      onWarning: () => undefined,
    });
    const out = await mgr.refreshEasyJwt("0142");
    expect(out).toBe(freshJwt);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.forceRefreshAulaToken).toBe(true);
    expect(calls[0]?.sessionKey).toMatch(/^aula-jwt-oauth:0142:/);
    expect(calls[1]?.sessionKey).toBe(calls[0]?.sessionKey);
  });

  it("keeps Android and iOS native bridges in parity for forceRefreshAulaToken & stale cookie cleanup", () => {
    const ktHttp = readFileSync(
      join(
        MOBILE_ROOT,
        "android/app/src/main/java/dk/taskero/app/AulaHttpBridge.kt",
      ),
      "utf8",
    );
    const ktStore = readFileSync(
      join(
        MOBILE_ROOT,
        "android/app/src/main/java/dk/taskero/app/AulaSessionStore.kt",
      ),
      "utf8",
    );
    const swiftHttp = readFileSync(
      join(MOBILE_ROOT, "ios/Taskero/Services/AulaHttpBridge.swift"),
      "utf8",
    );
    const swiftStore = readFileSync(
      join(MOBILE_ROOT, "ios/Taskero/Services/AulaSessionStore.swift"),
      "utf8",
    );

    expect(ktHttp).toContain("forceRefreshAulaToken");
    expect(ktHttp).toContain("clearStaleAulaCookies()");
    expect(ktHttp).toContain("renewAccessToken(force = true)");
    expect(ktStore).toContain("fun renewAccessToken(force: Boolean = false)");

    expect(swiftHttp).toContain("forceRefreshAulaToken");
    expect(swiftHttp).toContain("clearAulaCoreCookies()");
    expect(swiftHttp).toContain("renewAccessToken(force: true)");
    expect(swiftStore).toContain(
      "public func renewAccessToken(force: Bool = false)",
    );
  });

  it("extracts synthetic EasyIQ uge 50 actions (bibliotek/SFO-madpakke/idraet) and highlights (Luciaoptog + bagning)", () => {
    const uge50Text = [
      "Torsdag 10/12: Husk biblioteksbøger i tasken.",
      "Fredag 11/12: Vi spiser SFO-madpakke på turen, husk idrætstøj og badetøj.",
      "Fredag 11/12 kl. 08:00: Luciaoptog i hallen. Vi skal se Luciaoptog hos 3. årgang, og bagefter bagning af pebernødder med 5.a.",
    ].join("\n");

    const actions = extractHeuristicActions(uge50Text, {
      today: "2026-12-04",
      child: "Emil",
      source: "prose",
      weekStartIso: "2026-12-07",
      subjectHint: "Ugeplan uge 50",
    });
    const titles = actions.map((a) => `${a.date}:${a.title.toLowerCase()}`);
    expect(
      titles.some(
        (t) => t.startsWith("2026-12-10:") && t.includes("bibliotek"),
      ),
    ).toBe(true);
    expect(
      titles.some(
        (t) => t.startsWith("2026-12-11:") && /madpakke|idræt/.test(t),
      ),
    ).toBe(true);

    const highlights = extractSchoolDayHighlights({
      ugeplaner: [
        {
          id: "easyiq-w50-emil",
          childId: "child-emil",
          childName: "Emil",
          weekKey: "naeste_uge",
          isoWeek: "2026-W50",
          provider: "EasyIQ",
          plainText: uge50Text,
          sections: [
            {
              heading: "Fredag 11/12",
              body: "Fredag 11/12 kl. 08:00: Luciaoptog i hallen. Se Luciaoptog hos 3. årgang. Bagning af pebernødder med 5.a.",
            },
          ],
          contentHash: "hash-w50",
        },
      ],
      lessons: [],
      todayIso: "2026-12-04",
    });
    expect(
      highlights.some((h) => h.date === "2026-12-11" && /lucia/i.test(h.title)),
    ).toBe(true);
    expect(
      highlights.some(
        (h) => h.date === "2026-12-11" && /pebernødder/i.test(h.title),
      ),
    ).toBe(true);
  });

  it("keeps buildChunkCacheKey stable within a month and rolls over after monthly ordinal weekday passes", () => {
    const text = "Vi har valgt at lave legetøjsdag sidste fredag i hver måned.";
    const kEarly = buildChunkCacheKey({
      versionCode: 51,
      modelKey: "skole-gate-da-fp16.onnx",
      anchorDateIso: "2026-10-12",
      todayIso: "2026-12-04",
      source: "post",
      text,
    });
    const kSameOccurrence = buildChunkCacheKey({
      versionCode: 51,
      modelKey: "skole-gate-da-fp16.onnx",
      anchorDateIso: "2026-10-12",
      todayIso: "2026-12-20",
      source: "post",
      text,
    });
    const kNextMonth = buildChunkCacheKey({
      versionCode: 51,
      modelKey: "skole-gate-da-fp16.onnx",
      anchorDateIso: "2026-10-12",
      todayIso: "2026-12-26",
      source: "post",
      text,
    });
    expect(kSameOccurrence).toBe(kEarly);
    expect(kNextMonth).not.toBe(kEarly);
  });
});
