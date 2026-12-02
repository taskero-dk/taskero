import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  buildAulaJumpTarget,
  fetchLiveThreadExpansion,
  formatDanishTimestamp,
  resolveActionSource,
  resolveJumpTargetForSelection,
  resolveLunchMenuSource,
} from "../src/aula/source-message-lookup.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-27";

describe("source thread detail expansion & Aula jump target selection", () => {
  it("expands live thread detail via aula-thread-detail and falls back cleanly on error or 403", async () => {
    const state = buildDemoState(TODAY);
    const { bridge } = createFakeAulaBridge();
    const liveAction = state.actions.find(
      (a) => state.actionSourceMap?.[a.id] === "th:demo-th1",
    );
    expect(liveAction).toBeDefined();
    if (!liveAction) return;
    const source = resolveActionSource(state, liveAction, "Freja");
    expect(source).not.toBeNull();
    if (!source) return;

    const expandedBridge = {
      ...bridge,
      aulaHttpRequest: async (req: { url: string }) => {
        if (req.url.includes("method=messaging.getMessagesForThread")) {
          return {
            status: 200,
            body: JSON.stringify({
              status: { code: 0 },
              data: {
                messages: [
                  {
                    sendDateTime: `${TODAY}T09:15:00+01:00`,
                    text: { html: "<p>Første besked: Book tid i Aula.</p>" },
                    attachments: [
                      {
                        id: "att-th-1",
                        name: "tider.pdf",
                        file: { url: "https://www.aula.dk/files/tider.pdf" },
                      },
                    ],
                  },
                  {
                    sendDateTime: `${TODAY}T09:20:00+01:00`,
                    text: { html: "<p>Opfølgning: Lokale 24.</p>" },
                  },
                ],
              },
            }),
          };
        }
        return bridge.aulaHttpRequest({ ...req, method: "GET" });
      },
    };

    const okRes = await fetchLiveThreadExpansion({
      bridge: expandedBridge,
      source,
      apiVersion: 26,
    });
    expect(okRes.fetchedLive).toBe(true);
    expect(okRes.isSensitive403).toBe(false);
    expect(okRes.bodyText).toContain("Første besked: Book tid i Aula.");
    expect(okRes.bodyText).toContain("Opfølgning: Lokale 24.");
    expect(okRes.attachments.map((a) => a.name)).toEqual(["tider.pdf"]);

    const failingBridge = {
      ...bridge,
      aulaHttpRequest: async () => {
        throw new Error("Offline");
      },
    };
    const errRes = await fetchLiveThreadExpansion({
      bridge: failingBridge,
      source,
      apiVersion: 26,
    });
    expect(errRes.fetchedLive).toBe(false);
    expect(errRes.error).toBe("Offline");
    expect(errRes.bodyText).toBe(source.bodyText);

    const sensitiveRes = await fetchLiveThreadExpansion({
      bridge: expandedBridge,
      source: { ...source, isSensitive403: true },
      apiVersion: 26,
    });
    expect(sensitiveRes.fetchedLive).toBe(false);
    expect(sensitiveRes.isSensitive403).toBe(true);
  });

  it("links synced menu posts via postId and formats Danish timestamps & jump targets", async () => {
    const { bridge } = createFakeAulaBridge();
    const menuBridge = {
      ...bridge,
      aulaHttpRequest: async (req: { url: string; method: "GET" }) => {
        if (req.url.includes("method=posts.getAllPosts")) {
          return {
            status: 200,
            body: JSON.stringify({
              data: {
                posts: [
                  {
                    id: "post-menu-live",
                    title: "Menuplan uge 49",
                    content: {
                      html: "<p>Mandag: Tomatsuppe · Tirsdag: Fiskefrikadeller</p>",
                    },
                    publishAt: "2026-11-27T07:30:00Z",
                    ownerProfile: {
                      fullName: "Køkkenet",
                      institution: { institutionName: "Birkehøj SFO" },
                    },
                    sharedWithGroups: [{ name: "Alle forældre" }],
                    attachments: [],
                  },
                ],
              },
            }),
          };
        }
        return bridge.aulaHttpRequest(req);
      },
    };

    const synced = await syncLiveAula(buildDemoState(TODAY), menuBridge, TODAY);
    expect(synced.lunchMenus[0]?.postId).toBe("post-menu-live");
    const firstMenu = synced.lunchMenus[0];
    expect(firstMenu).toBeDefined();
    if (!firstMenu) return;

    const menuView = resolveLunchMenuSource(synced, firstMenu, "Emil");
    expect(menuView.sourceKey).toBe("post:post-menu-live");
    expect(menuView.bodyText).toContain("Tomatsuppe");

    const updatedJump = resolveJumpTargetForSelection(menuView, "ALL");
    expect(updatedJump).toEqual({
      subTab: "indbakke",
      focusKey: "post:post-menu-live",
      includeAllInInbox: true,
      includeSharedInInbox: true,
    });
    expect(
      buildAulaJumpTarget({
        kind: "thread",
        sourceKey: "th:1",
        childName: "Emil",
        actionable: true,
        currentSelectedChild: "Emil",
      }),
    ).toEqual({
      subTab: "indbakke",
      focusKey: "th:1",
      includeAllInInbox: false,
      includeSharedInInbox: false,
    });

    expect(formatDanishTimestamp("2026-11-27T07:30:00Z")).toBe(
      "27/11-2026 kl. 08:30",
    );
    expect(formatDanishTimestamp("2026-11-27")).toBe("27/11-2026");
  });
});
