import type { ExtractedAction } from "skole-parser";
import { describe, expect, it, vi } from "vitest";
import { fetchAllProviderWeekplans } from "../src/aula/aula-widgets.ts";
import { extractChunkWithCache } from "../src/aula/chunk-extractor.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { isExpectedEasyIqProbeWarning } from "../src/aula/provider-diagnostics.ts";
import {
  createSyncChunkTelemetry,
  recordChunkTelemetry,
} from "../src/aula/sync-diagnostics.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import { runSyncExtractionPipeline } from "../src/aula/sync-pipeline-helpers.ts";
import { extractEasyIqVerifyToken } from "../src/aula/weekplan-resilience.ts";
import { fetchEasyIqForChild } from "../src/aula/widget-easyiq-docendo.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { AulaChild, AulaPostItem, AulaThreadItem } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-12-01";
const DEMO = buildDemoState(TODAY);
const BASE_ACT = DEMO.actions[0] as ExtractedAction;
const BASE_TH = DEMO.threads[0] as AulaThreadItem;
const BASE_POST = DEMO.posts[0] as AulaPostItem;

function mkTestJwt(expUnixSec: number, sub = "user-1"): string {
  const b64u = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj)).toString("base64url");
  return `${b64u({ alg: "none", typ: "JWT" })}.${b64u({ sub, exp: expUnixSec })}.sig`;
}

describe("Build 45 ONNX/Core ML doorway & EasyIQ 401 hardening", () => {
  it("opens ONNX/Core ML rescue doorway for recent non-regex threads & posts, promotes rescued items, and respects guards", async () => {
    const mkThread = (
      id: string,
      over: Partial<AulaThreadItem> = {},
    ): AulaThreadItem => ({
      ...BASE_TH,
      threadId: id,
      subject: "Nissernes Landingsbane",
      bodyText: "Husk ekstra uldsokker til juleværkstedet fredag.",
      publishedAt: "2026-11-30T12:00:00Z",
      actionable: false,
      takeaway: "Ingen handling",
      isMenu: false,
      isSensitive403: false,
      attachments: [],
      ...over,
    });
    const mkPost = (
      id: string,
      over: Partial<AulaPostItem> = {},
    ): AulaPostItem => ({
      ...BASE_POST,
      postId: id,
      title: "ForældreNyt December",
      bodyText: "Alle børn skal have regntøj liggende i kurven hele ugen.",
      publishedAt: "2026-11-29T10:00:00Z",
      actionable: false,
      takeaway: "Ingen handling",
      isMenu: false,
      groups: ["2.A"],
      attachments: [],
      ...over,
    });

    const threads: AulaThreadItem[] = [
      mkThread("t-rescue"),
      mkThread("t-day15", { publishedAt: "2026-11-16T10:00:00Z" }),
      mkThread("t-sensitive", { isSensitive403: true }),
      mkThread("t-menu", { isMenu: true }),
      mkThread("t-old", { publishedAt: "2026-11-01T10:00:00Z" }),
    ];
    const posts: AulaPostItem[] = [
      mkPost("p-rescue"),
      mkPost("p-menu", { isMenu: true }),
      mkPost("p-flyer", { groups: ["Information udefra"] }),
    ];

    const calls: Array<{ id?: string; modelKey?: string }> = [];
    const pipeOn = await runSyncExtractionPipeline({
      bridge: createFakeAulaBridge().bridge,
      todayIso: TODAY,
      thisWeek: "2026-W49",
      calendarActions: [],
      calendarLessons: [],
      liveManualActions: [],
      weekPlanDocs: [],
      threads,
      posts,
      attCache: {},
      onnxGateActive: true,
      runChunk: async (p) => {
        calls.push({ id: p.sourceId, modelKey: p.modelKey });
        const rescued =
          p.sourceId === "th:t-rescue" || p.sourceId === "post:p-rescue";
        const acts = rescued
          ? [{ ...BASE_ACT, id: `act-${p.sourceId}`, title: "Husk uldsokker" }]
          : [];
        return {
          actions: acts,
          cacheHit: false,
          cacheKey: `k-${p.sourceId}`,
          engine: "Dansk Hybrid + ONNX CPU",
          producedBy: rescued ? "onnx+hybrid" : "heuristic",
          actionProducedBy: {},
          trace: {
            sourceId: p.sourceId ?? "",
            source: p.source,
            charsIn: p.text.length,
            truncated: false,
            cacheHit: false,
            ms: 5,
            outcome: "onnx_gate",
            actionCount: acts.length,
          },
        };
      },
    });

    expect(calls.map((c) => c.id)).toEqual([
      "th:t-rescue",
      "th:t-day15",
      "post:p-rescue",
    ]);
    expect(calls[1]?.modelKey).toBeUndefined();
    expect(threads[0]?.actionable).toBe(true);
    expect(threads[0]?.takeaway).toBe("Husk uldsokker");
    expect(posts[0]?.actionable).toBe(true);
    expect(posts[0]?.takeaway).toBe("Husk uldsokker");
    expect(pipeOn.actions.some((a) => a.id === "act-th:t-rescue")).toBe(true);

    calls.length = 0;
    await runSyncExtractionPipeline({
      bridge: createFakeAulaBridge().bridge,
      todayIso: TODAY,
      thisWeek: "2026-W49",
      calendarActions: [],
      calendarLessons: [],
      liveManualActions: [],
      weekPlanDocs: [],
      threads: [mkThread("t-off")],
      posts: [mkPost("p-off")],
      attCache: {},
      onnxGateActive: false,
      runChunk: async (p) => {
        calls.push({ id: p.sourceId });
        return {
          actions: [],
          cacheHit: false,
          cacheKey: "k",
          engine: "Dansk Hybrid-motor",
          producedBy: "heuristic",
          actionProducedBy: {},
          trace: {
            sourceId: p.sourceId ?? "",
            source: p.source,
            charsIn: 0,
            truncated: false,
            cacheHit: false,
            ms: 0,
            outcome: "heuristic",
            actionCount: 0,
          },
        };
      },
    });
    expect(calls).toEqual([]);
  });

  it("logs trace.outcome=onnx_gate and preserves Core ML / ONNX CPU aiEngine labels on cache hits", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const classifySpy = vi.fn(async (texts: string[]) => ({
      available: true,
      backend: "CoreML" as const,
      latencyMs: 9,
      results: texts.map(() => ({
        label: "pakke" as const,
        confidence: 0.94,
        probs: { stoej: 0.02, pakke: 0.94, opgave: 0.02, aendring: 0.02 },
      })),
    }));
    const chunk = await extractChunkWithCache({
      bridge: { ...base, classifySentencesOnnx: classifySpy },
      text: "Alle elever skal tage ekstra uldsokker med i skole på fredag.",
      todayIso: TODAY,
      weekLabel: "2026-W49",
      sourceLabel: "Aula-besked",
      sourceId: "th:coreml-1",
      source: "prose",
      cache: {},
      useGemma: false,
      modelKey: "onnx-gate",
    });
    expect(chunk.trace.outcome).toBe("onnx_gate");
    const t = createSyncChunkTelemetry();
    recordChunkTelemetry(t, chunk);
    expect(t.activeEngine).toBe("Dansk Hybrid + Core ML");

    const cachedBridge: TaskeroBridge = {
      ...base,
      getDeviceAndLlmInfo: async () => ({
        manufacturer: "Google",
        model: "Android Test Device",
        sdkInt: 37,
        totalMemMb: 15575,
        availMemMb: 4200,
        lowMemory: false,
        activeModelKey: "skole-gate-da-fp16.onnx",
        modelFormat: "onnx-gate",
        backend: "CPU",
        gpuInitFailed: false,
        gpuInitError: null,
        lastInitMs: null,
        lastError: null,
      }),
      classifySentencesOnnx: async () => ({
        available: true,
        backend: "CPU",
        latencyMs: 6,
        results: [],
      }),
    };
    const synced1 = await syncLiveAula(
      buildDemoState(TODAY),
      cachedBridge,
      TODAY,
    );
    expect(synced1.diagnostics.aiEngine).toBe("Dansk Hybrid + ONNX CPU");
    const synced2 = await syncLiveAula(synced1, cachedBridge, TODAY);
    expect(synced2.diagnostics.aiEngine).toBe("Dansk Hybrid + ONNX CPU");
  });

  it("forwards EasyIQ RequestVerificationToken, retries once with refreshed JWT on 401, and emits PII-free terminal 401 tags", async () => {
    const tokenHtml =
      '<form><input type="hidden" value="csrf-abc-12345" name="__RequestVerificationToken" /></form>';
    expect(extractEasyIqVerifyToken(tokenHtml)).toBe("csrf-abc-12345");

    const { bridge: base } = createFakeAulaBridge();
    const emil = DEMO.children[0] as AulaChild;
    const staleJwt = mkTestJwt(Math.floor(Date.now() / 1000) - 90);
    const freshJwt = mkTestJwt(Math.floor(Date.now() / 1000) + 3600);
    let jwtIssued = 0;
    const seenAuthHeaders: Array<{
      auth?: string;
      csrf?: string;
      key?: string;
    }> = [];

    const retryBridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("aulaToken.getAulaToken")) {
          jwtIssued += 1;
          return {
            status: 200,
            body: JSON.stringify({
              data: jwtIssued === 1 ? staleJwt : freshJwt,
            }),
          };
        }
        if (req.url.includes("/UgeplanWidget?")) {
          return { status: 200, body: tokenHtml };
        }
        if (req.url.includes("/AuthenticateAulaUser")) {
          seenAuthHeaders.push({
            auth: req.headers?.Authorization,
            csrf: req.headers?.RequestVerificationToken,
            key: req.sessionKey,
          });
          if (
            req.headers?.Authorization === `Bearer ${freshJwt}` &&
            req.headers?.RequestVerificationToken === "csrf-abc-12345"
          ) {
            return { status: 200, body: JSON.stringify({ loginId: "eiq-ok" }) };
          }
          return { status: 401, body: "Token expired" };
        }
        if (req.url.includes("/Calendar/WeekPlan")) {
          return {
            status: 200,
            body: JSON.stringify({
              IsVisible: true,
              Text: "<p>Husk madpakke.</p>",
            }),
          };
        }
        if (req.url.includes("/Calendar/CalendarGetWeekplanEvents")) {
          return { status: 200, body: "[]" };
        }
        return { status: 404, body: "" };
      },
    };

    const recovered = await fetchAllProviderWeekplans({
      bridge: retryBridge,
      apiUrl: "https://www.aula.dk/api/v25",
      widgets: { "0128": "EasyIQ" },
      guardianUserId: "secret-guardian-99",
      institutionCodes: ["751016"],
      children: [emil],
      thisWeek: "2026-W49",
      nextWeek: "2026-W50",
    });
    expect(recovered.docs.length).toBeGreaterThan(0);
    expect(recovered.warnings).toEqual([]);
    expect(seenAuthHeaders.some((s) => s.key?.endsWith(":refresh"))).toBe(true);
    expect(seenAuthHeaders.every((s) => s.csrf === "csrf-abc-12345")).toBe(
      true,
    );

    const terminalWarnings: string[] = [];
    const terminalBridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("/UgeplanWidget?")) {
          return { status: 200, body: tokenHtml };
        }
        if (req.url.includes("/AuthenticateAulaUser")) {
          return {
            status: 401,
            body: `Token expired for Emil Emil@example.dk ${freshJwt}`,
          };
        }
        return { status: 404, body: "" };
      },
    };
    await fetchEasyIqForChild({
      bridge: terminalBridge,
      jwt: staleJwt,
      guardianUserId: "secret-guardian-99",
      institutionCodes: ["751016"],
      children: [emil],
      child: emil,
      isoWeek: "2026-W49",
      weekKey: "denne_uge",
      refreshJwt: async () => freshJwt,
      onWarning: (w) => terminalWarnings.push(w),
    });
    expect(terminalWarnings).toContain("EasyIQ: auth HTTP 401");
    const diagLine = terminalWarnings.find((w) =>
      w.startsWith("EasyIQ: auth HTTP 401 ("),
    );
    expect(diagLine).toMatch(
      /^EasyIQ: auth HTTP 401 \(ttl=\d+s, bs=200, csrf=1, retry=1, reason=token_expired\)$/,
    );
    expect(diagLine).not.toMatch(/Emil|example\.dk|secret-guardian|751016/);
    expect(isExpectedEasyIqProbeWarning(diagLine ?? "")).toBe(true);
  });
});
