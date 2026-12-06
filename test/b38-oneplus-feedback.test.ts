import type { ExtractedAction } from "skole-parser";
import { describe, expect, it } from "vitest";
import { fetchAllProviderWeekplans } from "../src/aula/aula-widgets.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { shouldSkipMenuAttachmentOcr } from "../src/aula/sync-diagnostics.ts";
import {
  runSyncExtractionPipeline,
  type SyncRunChunkFn,
} from "../src/aula/sync-pipeline-helpers.ts";
import { buildBenchmarkBundlePayload } from "../src/auth/benchmark-bundle.ts";
import { buildActionReportTarget } from "../src/auth/beta-feedback-api.ts";
import { buildBetaReportSubmissionFields } from "../src/auth/beta-report-telemetry.ts";
import { createAnonContext, scrubText } from "../src/auth/bundle-anonymizer.ts";
import type {
  HttpBridgeRequest,
  TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import type {
  AulaAttachment,
  AulaChild,
  AulaPostItem,
  AulaThreadItem,
} from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-30";
const DEMO = buildDemoState(TODAY);
const BASE_CHILD = DEMO.children[0] as AulaChild;
const BASE_ACT = DEMO.actions[0] as ExtractedAction;
const BASE_TH = DEMO.threads[0] as AulaThreadItem;
const BASE_POST = DEMO.posts[0] as AulaPostItem;
const okJson = (d: unknown) => ({ status: 200, body: JSON.stringify(d) });
const EMPTY_PIPE = {
  todayIso: TODAY,
  thisWeek: "2026-W49",
  calendarActions: [],
  calendarLessons: [],
  liveManualActions: [],
  weekPlanDocs: [],
};

const mkAct = (
  id: string,
  title: string,
  date: string | null = null,
): ExtractedAction => ({
  ...BASE_ACT,
  id,
  title,
  quote: title,
  date,
  deadline: null,
});
const mkChild = (
  id: string,
  firstName: string,
  institutionCode: string,
): AulaChild => ({
  ...BASE_CHILD,
  id,
  userId: `u-${id}`,
  profileId: `p-${id}`,
  name: `${firstName} Test`,
  firstName,
  institutionCode,
});
const mkAtt = (
  id: string,
  name: string,
  kind: "pdf" | "image",
): AulaAttachment => ({
  id,
  name,
  kind,
  url: `https://media.aula.dk/files/${name}`,
});
const mkChunk = (
  p: Parameters<SyncRunChunkFn>[0],
  actions: ExtractedAction[],
  key: string,
) => ({
  actions,
  cacheHit: false,
  cacheKey: key,
  engine: "heuristic",
  producedBy: (p.source === "photo" ? "ocr" : "heuristic") as
    | "ocr"
    | "heuristic",
  actionProducedBy: {},
  trace: {
    sourceId: p.sourceId ?? "",
    source: p.source,
    charsIn: 0,
    truncated: false,
    cacheHit: false,
    ms: 1,
    outcome: "heuristic" as const,
    actionCount: actions.length,
  },
});
const withOcrBridge = (ocrFiles?: string[]): TaskeroBridge => {
  const { bridge } = createFakeAulaBridge();
  return {
    ...bridge,
    extractImageOrPdfText: async (req) => {
      ocrFiles?.push(req.fileName ?? "");
      return {
        ok: true,
        text: `OCR fra ${req.fileName}`,
        pages: 1,
        engine: "mlkit",
      };
    },
  };
};

describe("EasyIQ widget fallback & parser noise regressions", () => {
  it("prioritizes 0142 over 0128, falls back lazily, scopes X-ChildFilter by institution, and skips dead pairs on naeste_uge", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const daycare = mkChild("101", "Maja", "DC01");
    const schoolA = mkChild("102", "Noah", "SC01");
    const schoolB = mkChild("103", "Liva", "SC01");
    const seen: HttpBridgeRequest[] = [];

    const runWeekplans = (working: "0142" | "0128", children: AulaChild[]) =>
      fetchAllProviderWeekplans({
        bridge: {
          ...base,
          aulaHttpRequest: async (req) => {
            seen.push(req);
            if (req.url.includes("aulaToken.getAulaToken")) {
              return okJson({
                data: `jwt-${new URL(req.url).searchParams.get("widgetId") ?? ""}`,
              });
            }
            if (req.url.includes("/UgeplanWidget?"))
              return { status: 200, body: "ok" };
            if (req.url.includes("/AuthenticateAulaUser")) {
              const ok =
                req.headers?.Authorization === `Bearer jwt-${working}` &&
                req.headers?.["X-Child"] !== daycare.userId;
              return ok
                ? okJson({ loginId: "eiq-ok" })
                : { status: 401, body: "Unauthorized" };
            }
            if (req.url.includes("/Calendar/WeekPlan"))
              return okJson({ IsVisible: true, Text: "<p>Tur fredag.</p>" });
            if (req.url.includes("/Calendar/CalendarGetWeekplanEvents"))
              return okJson([]);
            return { status: 404, body: "" };
          },
        },
        apiUrl: "https://www.aula.dk/api/v26",
        widgets: { "0128": "EasyIQ 1", "0142": "EasyIQ 2" },
        guardianUserId: "guardian-1",
        institutionCodes: ["DC01", "SC01"],
        children,
        thisWeek: "2026-W49",
        nextWeek: "2026-W50",
      });

    const primary = await runWeekplans("0142", [daycare, schoolA, schoolB]);
    const authFor = (u: string) =>
      seen.filter(
        (r) =>
          r.url.includes("/AuthenticateAulaUser") &&
          r.headers?.["X-Child"] === u,
      );
    const hasAuth = (arr: HttpBridgeRequest[], w: string, wid: string) =>
      arr.some(
        (r) =>
          (!w || r.sessionKey?.includes(w)) &&
          r.headers?.Authorization === `Bearer jwt-${wid}`,
      );
    const [u101, u102] = [authFor("u-101"), authFor("u-102")];
    expect([primary.warnings, primary.docs.length]).toEqual([[], 4]);
    expect([
      hasAuth(u102, "", "0142"),
      hasAuth(u102, "W50", "0128"),
      u102[0]?.headers?.["X-ChildFilter"],
    ]).toEqual([true, false, "u-102,u-103"]);
    expect([
      u101.every((r) => r.headers?.["X-ChildFilter"] === "u-101"),
      u101.some((r) => r.sessionKey?.includes("W50")),
    ]).toEqual([true, false]);

    seen.length = 0;
    const fallback = await runWeekplans("0128", [daycare, schoolA]);
    const wids = seen
      .filter((r) => r.url.includes("getAulaToken"))
      .map((r) => new URL(r.url).searchParams.get("widgetId"));
    expect([
      fallback.warnings,
      fallback.docs.length,
      wids,
      hasAuth(authFor("u-102"), "W50", "0142"),
    ]).toEqual([[], 2, ["0142", "0128"], false]);
  });

  it("propagates subjectHint to attachment OCR and drops >21d undated actions while keeping future Årshjul items", async () => {
    const bridge = withOcrBridge();
    const chunkCalls: Array<Parameters<SyncRunChunkFn>[0]> = [];
    const runChunk: SyncRunChunkFn = async (p) => {
      chunkCalls.push(p);
      const k = `${p.sourceId ?? p.sourceLabel}-${chunkCalls.length}`;
      const actions = p.text.includes("Årshjul")
        ? [
            mkAct(`${k}-u`, "Undated note"),
            mkAct(`${k}-f`, "Forårsfest (Årshjul)", "2027-03-18"),
          ]
        : [mkAct(`${k}-u`, `Undated: ${p.sourceLabel}`)];
      return mkChunk(p, actions, k);
    };
    const mkTh = (
      id: string,
      subject: string,
      publishedAt: string,
      attachments: AulaAttachment[],
    ): AulaThreadItem => ({
      ...BASE_TH,
      threadId: id,
      subject,
      publishedAt,
      bodyText: "Se program.",
      actionable: true,
      attachments,
    });

    const res = await runSyncExtractionPipeline({
      ...EMPTY_PIPE,
      bridge,
      threads: [
        mkTh("th-old", "Skolefest d. 12/11-26", "2026-11-08T10:00:00Z", [
          mkAtt("att-old", "inv.pdf", "pdf"),
        ]),
        mkTh("th-21d", "Gamle støvler", "2026-11-09T10:00:00Z", []),
        mkTh("th-uge", "Ugebrev uge 49", "2026-11-29T10:00:00Z", [
          mkAtt("att-uge", "prog.pdf", "pdf"),
        ]),
      ],
      posts: [
        {
          ...BASE_POST,
          postId: "post-aars",
          title: "Årshjul 2026-2027",
          publishedAt: "2026-10-15T10:00:00Z",
          bodyText: "Årshjul oversigt.",
          actionable: true,
          isMenu: false,
          attachments: [mkAtt("att-aars", "aarshjul.pdf", "pdf")],
        },
      ],
      attCache: {},
      runChunk,
    });

    const hintOf = (sid: string) =>
      chunkCalls.find((c) => c.sourceId === sid)?.subjectHint;
    expect([
      hintOf("th:th-old#att:att-old"),
      hintOf("th:th-uge#att:att-uge"),
      hintOf("post:post-aars#att:att-aars"),
    ]).toEqual(["Skolefest d. 12/11-26", undefined, "Årshjul 2026-2027"]);
    expect([
      res.actions.some((a) => a.id.startsWith("th:th-old")),
      res.actions.some((a) => a.id.startsWith("th:th-21d")),
      res.actions.some(
        (a) => a.id.includes("post:post-aars") && a.date === "2027-03-18",
      ),
      res.actions.some(
        (a) => a.id.includes("post:post-aars") && a.date === null,
      ),
    ]).toEqual([false, true, true, false]);
  });

  it("caps >=4 image collage posts to 2 uncached image OCR calls and skips menu filenames / past-week menus", async () => {
    const ocrFiles: string[] = [];
    const bridge = withOcrBridge(ocrFiles);
    const noopChunk: SyncRunChunkFn = async (p) =>
      mkChunk(p, [], p.sourceId ?? "k");
    const runImgPost = (
      id: string,
      title: string,
      attachments: AulaAttachment[],
      attCache: Record<string, string>,
    ) =>
      runSyncExtractionPipeline({
        ...EMPTY_PIPE,
        bridge,
        threads: [],
        attCache,
        runChunk: noopChunk,
        posts: [
          {
            ...BASE_POST,
            postId: id,
            title,
            publishedAt: `${TODAY}T10:00:00Z`,
            actionable: false,
            isMenu: false,
            attachments,
          },
        ],
      });

    const imgs = (pfx: string, n: number) =>
      Array.from({ length: n }, (_, i) =>
        mkAtt(`${pfx}-${i}`, `${pfx}-${i}.jpg`, "image"),
      );
    await runImgPost(
      "post-juleboeger",
      "Julebøger",
      [...imgs("bog", 5), mkAtt("jb-pdf", "laeseliste.pdf", "pdf")],
      {},
    );
    expect(ocrFiles).toEqual(["bog-0.jpg", "bog-1.jpg", "laeseliste.pdf"]);

    ocrFiles.length = 0;
    await runImgPost("post-4imgs", "4 billeder", imgs("foto", 4), {
      "foto-0": "Allerede scannet",
    });
    expect(ocrFiles).toEqual(["foto-1.jpg", "foto-2.jpg"]);

    const skip = (
      isMenu: boolean,
      title: string,
      bodyText: string,
      name: string,
      thisWeek: string,
    ) =>
      shouldSkipMenuAttachmentOcr({
        isMenu,
        title,
        bodyText,
        attachments: [{ name, kind: "pdf" }],
        thisWeek,
      });
    const chTitle = "Menuplan uge 48 — ændring fredag";
    expect([
      skip(
        false,
        "Praktisk info",
        "Se vedhæftet",
        "madplan_uge49.pdf",
        "2026-W49",
      ),
      skip(true, chTitle, "Salatbar lukket", "menu_aendring.pdf", "2026-W49"),
      skip(true, chTitle, "Salatbar lukket", "menu_aendring.pdf", "2026-W48"),
    ]).toEqual([true, true, false]);
  });

  it("scrubs MobilePay Box codes like Box: 2104VQ across anonymized text and action titles", () => {
    const anonCtx = createAnonContext(DEMO, true);
    const plainCtx = createAnonContext(DEMO, false);
    const scrubbed = scrubText(
      anonCtx,
      "Betal 150 kr. til Box: 2104VQ (eller box 9876ab) senest fredag.",
    );
    expect(scrubbed).toBe(
      "Betal 150 kr. til Box: [BOX] (eller box [BOX]) senest fredag.",
    );
    expect([
      scrubText(anonCtx, scrubbed),
      scrubText(plainCtx, "Box: 2104VQ"),
    ]).toEqual([scrubbed, "Box: 2104VQ"]);

    const boxAct = {
      ...mkAct("act-box-1", "Klassekasse (Box: 2104VQ)", "2026-12-04"),
      quote: "Indbetal 200 kr. på Box: 2104VQ",
    };
    const nextState = { ...DEMO, actions: [boxAct, ...DEMO.actions] };
    const bundle = buildBenchmarkBundlePayload(nextState, TODAY, true) as {
      itemData: {
        actions: Array<{ id: string; title: string; quote: string }>;
      };
    };
    const bundledBox = bundle.itemData.actions.find(
      (a) => a.id === "act-box-1",
    );
    expect([bundledBox?.title, bundledBox?.quote]).toEqual([
      "Klassekasse (Box: [BOX])",
      "Indbetal 200 kr. på Box: [BOX]",
    ]);

    const fields = buildBetaReportSubmissionFields({
      target: buildActionReportTarget(nextState, boxAct),
      childrenList: DEMO.children,
      excludePrivateThreads: true,
      includeRawDetails: true,
      anonymize: true,
      expectedChild: null,
      note: "Box#2104VQ",
      platform: "android",
    });
    expect(JSON.stringify(fields)).not.toContain("2104VQ");
    expect(fields.note).toBe("Box#[BOX]");
  });
});
