import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncAndBackfillSfoHistory } from "../src/aula/sfo-history-backfill.ts";
import { stripDemoSfoHistory } from "../src/aula/sfo-timeline.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import { buildBenchmarkBundlePayload } from "../src/auth/benchmark-bundle.ts";
import { createAnonContext, scrubText } from "../src/auth/bundle-anonymizer.ts";
import type { AulaChild, TaskeroAppState } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-27";

interface BundleView {
  itemData: {
    lessons: Array<{ date: string; subject: string; note?: string }>;
    threads: Array<{ bodyText: string; sender: string }>;
    posts: Array<{ postId?: string; bodyText: string }>;
    ugeplaner: Array<{ plainText: string }>;
    attachmentTextCache: Record<string, string>;
    chunks: Array<{ sourceId: string }>;
    sfoHistory: {
      childrenCount: number;
      byChild: Record<string, Record<string, number>>;
    };
  };
}

function makeChild(id: string, firstName: string): AulaChild {
  return {
    id,
    userId: `u-${id}`,
    profileId: `p-${id}`,
    name: `${firstName} Test`,
    firstName,
    institutionName: "Birkehøj Skole",
    institutionCode: "BH01",
    className: "0.A",
    classGroupId: "g-0a",
  };
}

describe("v0.3.10 polish: privacy scrubbing & live sfoHistory cleanup", () => {
  it("scrubs Vikar:, Lærer:, Kh./Hilsen signatures and preserves numeric chunk.sourceId", () => {
    const base = buildDemoState(TODAY);
    const post0 = base.posts[0];
    const thread0 = base.threads[0];
    if (!post0 || !thread0) throw new Error("Missing demo post/thread");

    const state: TaskeroAppState = {
      ...base,
      mode: "live",
      lessons: [
        {
          child: "Emil",
          date: "2026-11-30",
          subject: "Matematik",
          note: "Vikar: Mette Holm · 09:50-11:20 · lok. 12",
        },
        {
          child: "Freja",
          date: "2026-11-30",
          subject: "Dansk",
          note: "Vikar: Bo · 08:00-08:45 · lok. 4",
        },
      ],
      ugeplaner: [
        {
          id: "EasyIQ:demo-c1:denne_uge",
          childId: "demo-c1",
          childName: "Emil",
          weekKey: "denne_uge",
          isoWeek: "2026-W49",
          provider: "EasyIQ",
          sections: [
            {
              heading: "Ugebrev",
              body: "Lærer: Anders Lind & Signe Bruun\nMette Holm kommer tirsdag.\nMange hilsner fra Anna Holm, Peter Krog og Sofie!",
            },
          ],
          plainText:
            "Ugebrev\nLærer: Anders Lind & Signe Bruun\nMette Holm kommer tirsdag.\nMange hilsner fra Anna Holm, Peter Krog og Sofie!",
          contentHash: "h-uge",
        },
      ],
      posts: [
        {
          ...post0,
          postId: "13936746",
          bodyText:
            "Ring på 13936746 ved spørgsmål.\nVi ses mandag! Kh. Kasper Lind.\nHilsen alle forældre",
        },
      ],
      threads: [
        {
          ...thread0,
          threadId: "87654321",
          bodyText:
            "Send en hilsen til mormor.\nMange hilsner\nNanna Vestergaard",
          debugMeta: {
            rawKeys: [],
            regardingChildrenRaw: [],
            sharedWithGroupsRaw: [{ name: "3.A" }],
            recipientsRaw: [],
            matchedChild: "Sofie",
            matchReason: "group-match",
            institutionCode: "SK01",
          },
        },
      ],
      attachmentTextCache: {
        "att-1": "Lærer: Lene Dal\nKh. Thomas",
      },
      diagnostics: {
        ...base.diagnostics,
        chunks: [
          {
            sourceId: "post:13936746",
            source: "post",
            charsIn: 80,
            truncated: false,
            cacheHit: false,
            ms: 0,
            outcome: "heuristic",
            actionCount: 1,
          },
          {
            sourceId: "post:13936746#att:220503276",
            source: "photo",
            charsIn: 40,
            truncated: false,
            cacheHit: false,
            ms: 0,
            outcome: "ocr",
            actionCount: 1,
          },
        ],
      } as TaskeroAppState["diagnostics"],
    };

    const anonBundle = buildBenchmarkBundlePayload(state, TODAY, true, {
      excludePrivateThreads: true,
    }) as unknown as BundleView;
    const rawJson = JSON.stringify(anonBundle);

    for (const leaked of [
      "Mette Holm",
      "Anders Lind",
      "Signe Bruun",
      "Anna Holm",
      "Peter Krog",
      "Sofie",
      "Kasper Lind",
      "Nanna Vestergaard",
      "Lene Dal",
      "Thomas",
      "Vikar: Bo",
    ]) {
      expect(rawJson).not.toContain(leaked);
    }

    expect(anonBundle.itemData.lessons[0]?.note).toMatch(
      /^Vikar: Person \d+ · 09:50-11:20 · lok\. 12$/,
    );
    expect(anonBundle.itemData.lessons[1]?.note).toMatch(
      /^Vikar: Person \d+ · 08:00-08:45 · lok\. 4$/,
    );
    expect(anonBundle.itemData.posts[0]?.bodyText).toContain("Ring på [tlf]");
    expect(anonBundle.itemData.posts[0]?.bodyText).toContain(
      "Hilsen alle forældre",
    );
    expect(anonBundle.itemData.threads[0]?.bodyText).toContain(
      "Send en hilsen til mormor.",
    );
    const postToken = anonBundle.itemData.posts[0]?.postId ?? "";
    expect(postToken).toMatch(/^\[POST_\d+\]$/);
    const chunkIds = anonBundle.itemData.chunks.map((c) => c.sourceId);
    expect(chunkIds[0]).toBe(`post:${postToken}`);
    expect(chunkIds[1]).toMatch(
      new RegExp(
        `^post:${postToken.replace(/[[\]]/g, "\\$&")}#att:\\[ATT_\\d+\\]$`,
      ),
    );
    expect(rawJson).not.toContain("13936746");
    expect(rawJson).not.toContain("220503276");
    expect(rawJson).not.toContain("87654321");

    const ctx = createAnonContext(state, true);
    const once = scrubText(
      ctx,
      "Lærer: Dansk\nKh. Kontoret\nMange hilsner fra personalet\nHilsen Bo",
    );
    expect(once).toContain("Lærer: Dansk");
    expect(once).toContain("Kh. Kontoret");
    expect(once).toContain("Mange hilsner fra personalet");
    expect(once).toMatch(/Hilsen Person \d+/);
    expect(scrubText(ctx, once)).toBe(once);

    const unanonBundle = buildBenchmarkBundlePayload(
      state,
      TODAY,
      false,
    ) as unknown as BundleView;
    expect(unanonBundle.itemData.lessons[0]?.note).toContain("Mette Holm");
    expect(unanonBundle.itemData.posts[0]?.bodyText).toContain("Kasper Lind");
  });

  it("strips legacy demo sfoHistory keys on live sync and live benchmark summaries", async () => {
    const { bridge } = createFakeAulaBridge();
    const demo = buildDemoState(TODAY);
    expect(Object.keys(demo.sfoHistory ?? {})).toEqual(["c-emil", "c-freja"]);

    const synced = await syncLiveAula(demo, bridge, TODAY);
    expect(synced.mode).toBe("live");
    expect(Object.keys(synced.sfoHistory ?? {})).not.toContain("c-emil");
    expect(Object.keys(synced.sfoHistory ?? {})).not.toContain("c-freja");
    expect(Object.keys(synced.sfoHistory ?? {})).toEqual(["2001", "2002"]);

    const children: AulaChild[] = [
      makeChild("3001", "Alma"),
      makeChild("3002", "Noah"),
      makeChild("3003", "Clara"),
    ];
    const backfilled = await syncAndBackfillSfoHistory({
      bridge,
      apiUrl: "https://www.aula.dk/api/v26",
      children,
      presence: [],
      todayIso: TODAY,
      prevHistory: {
        "c-emil": demo.sfoHistory?.["c-emil"] ?? {},
        "c-freja": demo.sfoHistory?.["c-freja"] ?? {},
        "3001": {
          [TODAY]: [{ time: "07:55", kind: "checkin", label: "Tjekket ind" }],
        },
      },
      isBackground: true,
    });
    expect(Object.keys(backfilled)).toEqual(["3001"]);

    const pollutedLive: TaskeroAppState = {
      ...synced,
      children,
      sfoHistory: {
        ...demo.sfoHistory,
        "3001": {
          [TODAY]: [{ time: "07:55", kind: "checkin", label: "Tjekket ind" }],
        },
      },
    };
    const bundle = buildBenchmarkBundlePayload(
      pollutedLive,
      TODAY,
      true,
    ) as unknown as BundleView;
    expect(bundle.itemData.sfoHistory.childrenCount).toBe(1);
    expect(Object.keys(bundle.itemData.sfoHistory.byChild)).toEqual(["Barn A"]);
    expect(
      stripDemoSfoHistory({ "c-emil": {}, "demo-c1": {}, "3001": {} }),
    ).toEqual({ "3001": {} });
  });
});
