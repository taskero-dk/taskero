import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type ExtractedAction, hashContent } from "skole-parser";
import { describe, expect, it } from "vitest";
import { fetchSilentInboxAndPosts } from "../src/aula/aula-inbox-api.ts";
import { mergeAulaAttachments } from "../src/aula/aula-thread-detail.ts";
import { extractChunkWithCache } from "../src/aula/chunk-extractor.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import {
  APP_VERSION,
  APP_VERSION_CODE,
} from "../src/auth/beta-feedback-api.ts";
import type {
  HttpBridgeRequest,
  TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import type { AulaChild } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const MOBILE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-11-29";

const mkAct = (
  over: Partial<ExtractedAction> & { id: string; title: string },
): ExtractedAction => ({
  source: "prose",
  date: "2026-12-02",
  deadline: null,
  type: "husk",
  timePlace: null,
  rsvpPhone: null,
  mobilePayBox: null,
  amountDkk: null,
  url: null,
  quote: over.title,
  prepLeadDays: 1,
  smsRsvpHref: null,
  ...over,
});

describe("Build 35 version, cache invalidation & fresh attachment URLs", () => {
  it("aligns Build 52 constants across JS, Android & iOS 0.3.14 (52) and invalidates prior chunk cache", async () => {
    expect(APP_VERSION).toBe("0.3.14-beta");
    expect(APP_VERSION_CODE).toBe(52);
    const gradle = readFileSync(
      join(MOBILE_ROOT, "android/app/build.gradle.kts"),
      "utf8",
    );
    expect(gradle).toMatch(/versionCode = 52\b/);
    expect(gradle).toContain('versionName = "0.3.14-beta"');
    const pkg = JSON.parse(
      readFileSync(join(MOBILE_ROOT, "package.json"), "utf8"),
    ) as { version?: string };
    expect(pkg.version).toBe("0.3.14");

    const { bridge } = createFakeAulaBridge();
    const text = "Husk idrætstøj onsdag d. 2/12.";
    const v3Key = hashContent(
      `v3|heuristic|2026-11-30|Ugebrev|Sofie|prose|${text}`,
    );
    const b34Key = hashContent(
      `v4-b34|heuristic|2026-11-30|Ugebrev|Sofie|prose|${text}`,
    );
    const cache: Record<string, ExtractedAction[]> = {
      [v3Key]: [mkAct({ id: "stale-v3", title: "Forældet v3" })],
      [b34Key]: [mkAct({ id: "stale-b34", title: "Forældet b34" })],
    };

    const opts = {
      bridge,
      text,
      todayIso: TODAY,
      weekLabel: "2026-W49",
      sourceLabel: "EasyIQ ugeplan",
      child: "Sofie",
      source: "prose" as const,
      weekStartIso: "2026-11-30",
      subjectHint: "Ugebrev",
      cache,
      useGemma: false,
      modelKey: "heuristic",
    };
    const res1 = await extractChunkWithCache(opts);
    expect(res1.cacheHit).toBe(false);
    expect(res1.cacheKey).toBe(
      hashContent(
        `v4-b${APP_VERSION_CODE}|heuristic|2026-11-30|Ugebrev|Sofie|prose|${text}`,
      ),
    );
    expect(res1.actions.some((a) => /idrætstøj/i.test(a.title))).toBe(true);
    expect((await extractChunkWithCache(opts)).cacheHit).toBe(true);
  });

  it("prefers fresh attachment URLs while preserving ocrText in mergeAulaAttachments", () => {
    const merged = mergeAulaAttachments(
      [
        {
          id: "att-10",
          name: "invite.pdf",
          kind: "pdf",
          url: "https://media.aula.dk/files/invite.pdf?sig=FRESH",
        },
        { id: "att-11", name: "kort.jpg", kind: "image", url: "" },
      ],
      [
        {
          id: "att-10",
          name: "invite.pdf",
          kind: "pdf",
          url: "https://media.aula.dk/files/invite.pdf?sig=OLD",
          ocrText: "Fødselsdag d. 12/12",
        },
        {
          id: "att-11",
          name: "kort.jpg",
          kind: "image",
          url: "https://media.aula.dk/files/kort.jpg?sig=FALLBACK",
          ocrText: "Birkestien 14",
        },
      ],
    );
    expect(merged).toEqual([
      {
        id: "att-10",
        name: "invite.pdf",
        kind: "pdf",
        url: "https://media.aula.dk/files/invite.pdf?sig=FRESH",
        ocrText: "Fødselsdag d. 12/12",
      },
      {
        id: "att-11",
        name: "kort.jpg",
        kind: "image",
        url: "https://media.aula.dk/files/kort.jpg?sig=FALLBACK",
        ocrText: "Birkestien 14",
      },
    ]);
  });

  it("refreshes expired signed attachment URLs on reused older threads missing from attCache", async () => {
    const { bridge } = createFakeAulaBridge();
    const expiredUrl = "https://media.aula.dk/files/julefest.pdf?sig=EXPIRED";
    const freshUrl = "https://media.aula.dk/files/julefest.pdf?sig=FRESH35";
    const lmFreshUrl = "https://media.aula.dk/files/cached.pdf?sig=NEWLM";
    const detailCalls: string[] = [];
    const ocrUrls: string[] = [];
    const baseMeta = {
      matchReason: "id-match",
      institutionCode: "SK01",
      rawKeys: [],
      regardingChildrenRaw: [],
      recipientsRaw: [],
      sharedWithGroupsRaw: [],
    };
    const prevThreads = [
      {
        threadId: "th-old-uncached",
        latestMessageId: "m-old-1",
        subject: "Invitation til julefest 14/12",
        sender: "Forældrerådet",
        publishedAt: "2026-11-12T09:00:00Z",
        childName: "Emil",
        debugMeta: { matchedChild: "Emil", ...baseMeta },
        bodyText: "Se vedhæftede invitation til julefest.",
        isSensitive403: false,
        unreadInAula: false,
        actionable: true,
        takeaway: "Julefest",
        isMenu: false,
        attachments: [
          {
            id: "att-uncached",
            name: "julefest.pdf",
            kind: "pdf" as const,
            url: expiredUrl,
          },
        ],
        contentHash: "h1",
      },
      {
        threadId: "th-already-cached",
        latestMessageId: "m-cached-1",
        subject: "Julefrokost 18/12",
        sender: "Forældre",
        publishedAt: "2026-11-15T10:00:00Z",
        childName: "Freja",
        debugMeta: { matchedChild: "Freja", ...baseMeta },
        bodyText: "Se program.",
        isSensitive403: false,
        unreadInAula: false,
        actionable: true,
        takeaway: "Julefrokost",
        isMenu: false,
        attachments: [
          {
            id: "att-cached",
            name: "cached.pdf",
            kind: "pdf" as const,
            url: "https://media.aula.dk/files/cached.pdf?sig=OLDLM",
            ocrText: "Tidligere scannet tekst",
          },
        ],
        contentHash: "h2",
      },
    ];
    const customBridge: TaskeroBridge = {
      ...bridge,
      extractImageOrPdfText: async (req) => {
        ocrUrls.push(req.remoteUrl ?? "");
        return req.remoteUrl === freshUrl
          ? {
              ok: true,
              text: "Julefest mandag d. 14/12 kl. 17:00. S.U. senest 5/12 til 12345678.",
              pages: 1,
              engine: "mlkit",
            }
          : { ok: false, text: "", pages: 0, engine: "mlkit" };
      },
      aulaHttpRequest: async (req: HttpBridgeRequest) => {
        if (req.url.includes("method=messaging.getThreads")) {
          return {
            status: 200,
            body: JSON.stringify({
              data: {
                threads: [
                  {
                    id: "th-old-uncached",
                    read: true,
                    subject: "Invitation til julefest 14/12",
                    creator: { fullName: "Forældrerådet" },
                    latestMessage: {
                      id: "m-old-1",
                      sendDateTime: "2026-11-12T09:00:00Z",
                      text: "Se vedhæftede invitation til julefest.",
                      attachments: [],
                    },
                  },
                  {
                    id: "th-already-cached",
                    read: true,
                    subject: "Julefrokost 18/12",
                    creator: { fullName: "Forældre" },
                    latestMessage: {
                      id: "m-cached-1",
                      sendDateTime: "2026-11-15T10:00:00Z",
                      text: "Se program.",
                      attachments: [
                        {
                          id: "att-cached",
                          name: "cached.pdf",
                          file: { url: lmFreshUrl },
                        },
                      ],
                    },
                  },
                ],
              },
            }),
          };
        }
        if (req.url.includes("method=messaging.getMessagesForThread")) {
          detailCalls.push(req.url);
          return {
            status: 200,
            body: JSON.stringify({
              status: { code: 0 },
              data: {
                messages: [
                  {
                    sendDateTime: "2026-11-12T09:00:00Z",
                    text: "Se vedhæftede invitation til julefest.",
                    attachments: [
                      {
                        id: "att-uncached",
                        name: "julefest.pdf",
                        file: { url: freshUrl },
                      },
                    ],
                  },
                ],
              },
            }),
          };
        }
        return req.url.includes("method=posts.getAllPosts")
          ? { status: 200, body: JSON.stringify({ data: { posts: [] } }) }
          : bridge.aulaHttpRequest(req);
      },
    };

    const children: AulaChild[] = buildDemoState(TODAY).children;
    const inbox = await fetchSilentInboxAndPosts({
      bridge: customBridge,
      apiUrl: "https://www.aula.dk/api/v26",
      children,
      institutionProfileIds: [],
      todayIso: TODAY,
      prevThreads,
      attCache: { "att-cached": "Tidligere scannet tekst" },
    });
    expect(detailCalls).toHaveLength(1);
    expect(detailCalls[0]).toContain("th-old-uncached");
    expect(
      inbox.threads.find((t) => t.threadId === "th-old-uncached")
        ?.attachments[0]?.url,
    ).toBe(freshUrl);
    expect(
      inbox.threads.find((t) => t.threadId === "th-already-cached")
        ?.attachments[0],
    ).toMatchObject({ url: lmFreshUrl, ocrText: "Tidligere scannet tekst" });

    const synced = await syncLiveAula(
      {
        ...buildDemoState(TODAY),
        threads: prevThreads,
        attachmentTextCache: { "att-cached": "Tidligere scannet tekst" },
      },
      customBridge,
      TODAY,
    );
    expect(ocrUrls).toEqual([freshUrl]);
    expect(synced.attachmentTextCache["att-uncached"]).toContain("12345678");
    expect(synced.actions.some((a) => a.rsvpPhone === "12345678")).toBe(true);
  });
});
