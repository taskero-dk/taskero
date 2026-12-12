import { describe, expect, it, vi } from "vitest";
import { executeClearCacheAndReload } from "../src/aula/clear-cache-helper.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  buildBenchmarkBundlePayload,
  buildBenchmarkBundlePayloadAsync,
} from "../src/auth/benchmark-bundle.ts";
import { isPrivateSnapshotThread } from "../src/auth/bundle-privacy.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import {
  performAulaLogoutReset,
  performWipeAllReset,
} from "../src/controller-action-helpers.ts";
import type { TaskeroAppState } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-12-11";
const must = <T>(v: T | undefined): T => {
  if (v === undefined) throw new Error("Missing demo fixture");
  return v;
};

function makeGdprRichState(): TaskeroAppState {
  const base = buildDemoState(TODAY);
  const child = { ...must(base.children[0]), id: "448899", firstName: "Sofie" };
  const [thread0, post0, uge0, lesson0, act0] = [
    must(base.threads[0]),
    must(base.posts[0]),
    must(base.ugeplaner[0]),
    must(base.lessons[0]),
    must(base.actions[0]),
  ];
  const groupMeta = {
    rawKeys: ["id"],
    regardingChildrenRaw: [
      { id: "448899", profileId: "556677", name: "Sofie" },
    ],
    sharedWithGroupsRaw: [{ id: "334455", groupId: "667788", name: "3.A" }],
    recipientsRaw: [{ userId: "112233", name: "Mette Holm" }],
    matchedChild: "Sofie",
    matchReason: "group-match",
    institutionCode: "SK01",
  };
  return {
    ...base,
    mode: "live",
    children: [child],
    lessons: [
      {
        ...lesson0,
        child: "Sofie",
        subject: "Dansk med Sofie og Mette Holm (22334455)",
        note: `${"A".repeat(235)} Sofie 123456-7890 mor@skole.dk`,
      },
    ],
    ugeplaner: [
      {
        ...uge0,
        id: "448899:ugeplan:2026-W50",
        childId: "448899",
        childName: "Sofie",
        plainText: `${"X".repeat(595)} Sofie 22334455`,
      },
    ],
    posts: [
      {
        ...post0,
        postId: "99112233",
        childName: "Sofie",
        bodyText: `${"Y".repeat(595)} Sofie mor@skole.dk`,
        attachments: [
          {
            id: "77665544",
            name: "Sofie_tur.pdf",
            kind: "pdf",
            url: "https://www.aula.dk/api/v22/att/77665544",
          },
        ],
        debugMeta: groupMeta,
      },
    ],
    threads: [
      {
        ...thread0,
        threadId: "88112233",
        subject: "Spørgsmål fra mor",
        bodyText: "Hej, kan vi tale om Sofies trivsel?",
        debugMeta: undefined,
      },
      {
        ...thread0,
        threadId: "88112244",
        subject: "Ugebrev 3.A",
        bodyText: "Husk svømmetøj mandag. Kh. Mette Holm",
        debugMeta: { ...groupMeta, recipientsRaw: [] },
      },
    ],
    actions: [
      { ...act0, id: "act-1", child: "Sofie" },
      { ...act0, id: "act-2", child: "Sofie" },
    ],
    manualActions: [
      {
        ...act0,
        id: "manual-1",
        title: "Aflever seddel til Lærer: Hanne Krogh",
        source: "photo",
        child: "Sofie",
        quote: "Kh. Hanne Krogh · ring 22334455",
      },
    ],
    attachmentTextCache: { "77665544": "Bilag til Hanne Krogh og Sofie" },
    actionSourceMap: {
      "act-1": "post:99112233#att:77665544",
      "act-2": "uge:448899:ugeplan:2026-W50",
    },
    diagnostics: {
      ...base.diagnostics,
      providerDiagnostics: [
        {
          provider: "minuddannelse",
          discoveredWidgets: [
            { name: "Ugeplan for Sofie 3.A", widgetId: "w-1" },
          ],
          warnings: ["Timeout for Sofie (mor@skole.dk)"],
        },
      ],
    } as TaskeroAppState["diagnostics"],
  };
}

describe("GDPR remediation — mobile wipe, redaction & ID tokenization", () => {
  it("P0 #2a: wipe, logout & clearCache clear attachments, widgets, and storage", async () => {
    const logoutAulaAndWipeSession = vi.fn().mockResolvedValue(undefined);
    const clearAttachmentCache = vi.fn().mockResolvedValue(undefined);
    const updateHomeWidget = vi.fn().mockResolvedValue(undefined);
    const consumeNativeCheckedIds = vi.fn().mockResolvedValue([]);
    const bridge = {
      ...createFakeAulaBridge().bridge,
      logoutAulaAndWipeSession,
      clearAttachmentCache,
      updateHomeWidget,
      consumeNativeCheckedIds,
    } as unknown as TaskeroBridge;
    const logoutAccount = vi.fn().mockResolvedValue(undefined);
    const applied: TaskeroAppState[] = [];
    const noop = vi.fn();
    const baseDeps = {
      bridge,
      todayIso: TODAY,
      clearOverlap: noop,
      setNeedsReauth: noop,
      setLoginSuccessNotice: noop,
    };

    await performWipeAllReset({
      ...baseDeps,
      logoutAccount,
      applyState: (next) => applied.push(next),
    });
    expect(logoutAulaAndWipeSession).toHaveBeenCalledTimes(1);
    expect(clearAttachmentCache).toHaveBeenCalledTimes(1);
    expect(updateHomeWidget).toHaveBeenCalledWith(
      expect.objectContaining({ pendingCount: 0, items: [] }),
    );
    expect(logoutAccount).toHaveBeenCalledTimes(1);
    expect(applied[0]?.mode).toBe("demo");

    await performAulaLogoutReset({
      ...baseDeps,
      setBannerError: noop,
      applyState: noop,
    });
    await executeClearCacheAndReload({
      bridge,
      prevState: makeGdprRichState(),
      clearManualSlips: true,
      todayIso: TODAY,
      applyState: noop,
      onReloadSync: vi.fn().mockResolvedValue(undefined),
    });
    expect(clearAttachmentCache).toHaveBeenCalledTimes(3);
    expect(updateHomeWidget).toHaveBeenCalledTimes(3);
  });

  it("P1 #7 & P2 #11/#12: safe defaults, scrubbing, fail-closed threads & ID tokenization", async () => {
    const state = makeGdprRichState();
    const syncPayload = buildBenchmarkBundlePayload(state, TODAY);
    const asyncPayload = await buildBenchmarkBundlePayloadAsync({
      state,
      bridge: createFakeAulaBridge().bridge,
      todayIso: TODAY,
    });
    const forbidden =
      "Sofie|Mette Holm|Hanne Krogh|mor@skole.dk|22334455|123456-7890|448899|99112233|77665544|88112233|88112244|556677|334455|667788|112233|Sofies trivsel".split(
        "|",
      );
    for (const payload of [syncPayload, asyncPayload]) {
      const json = JSON.stringify(payload);
      const itemData = payload.itemData as {
        anonymized: boolean;
        excludePrivateThreads: boolean;
        lessons: Array<{ subject: string }>;
        threads: Array<{ threadId: string }>;
        attachmentTextCache: Record<string, string>;
        actionSourceMap: Record<string, string>;
      };
      expect(itemData.anonymized).toBe(true);
      expect(itemData.excludePrivateThreads).toBe(true);
      for (const s of forbidden) expect(json, `leaked ${s}`).not.toContain(s);
      expect(itemData.lessons[0]?.subject).toContain("Barn A");
      expect(itemData.lessons[0]?.subject).toContain("[tlf]");
      expect(itemData.threads).toHaveLength(1);
      expect(itemData.threads[0]?.threadId).toBe("[TH_1]");
      expect(Object.keys(itemData.attachmentTextCache)).toEqual(["[ATT_1]"]);
      expect(itemData.actionSourceMap["act-1"]).toMatch(
        /^post:\[POST_\d+\]#att:\[ATT_\d+\]$/,
      );
      expect(itemData.actionSourceMap["act-2"]).toMatch(
        /^uge:\[CHILD_\d+\]:ugeplan:2026-W50$/,
      );
    }

    expect(
      isPrivateSnapshotThread({ subject: "Tilfældig besked", bodyText: "Hej" }),
    ).toBe(true);
    expect(
      isPrivateSnapshotThread({ subject: "Ugebrev 3.A", bodyText: "Husk tur" }),
    ).toBe(false);
  });
});
