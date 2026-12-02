import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h, options, render } from "preact";
import { describe, expect, it, vi } from "vitest";
import { fetchThreadMessagesDetail } from "../src/aula/aula-thread-detail.ts";
import {
  isAulaAuthenticatedMediaUrl,
  openAulaAttachmentWithRefresh,
} from "../src/aula/open-attachment-helper.ts";
import type { SourceMessageView } from "../src/aula/source-message-lookup.ts";
import { SourceMessageModal } from "../src/components/SourceMessageModal.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const MOBILE_ROOT = resolve(import.meta.dirname, "..");

function makeThreadSource(url: string): SourceMessageView {
  return {
    kind: "thread",
    sourceKey: "th:9001",
    title: "Juletrivselsarrangement",
    senderOrAuthor: "Mette Lærer",
    childName: "Emil",
    cohortBadges: ["2A"],
    publishedAt: "2026-11-12T06:21:00Z",
    bodyText: "I dag får jeres børn en invitation med hjem.",
    attachments: [
      {
        id: "att-9001",
        name: "IMG_8355.jpeg",
        kind: "image",
        url,
        ocrText: "Trivselsgruppe 2 inviterer til JULEHYGGE for 2.a",
      },
    ],
    googleDocLinks: [],
    threadItem: {
      threadId: "9001",
      latestMessageId: "m-1",
      subject: "Juletrivselsarrangement",
      sender: "Mette Lærer",
      publishedAt: "2026-11-12T06:21:00Z",
      childName: "Emil",
      bodyText: "I dag får jeres børn en invitation med hjem.",
      isSensitive403: false,
      unreadInAula: false,
      isMenu: false,
      actionable: true,
      takeaway: "",
      attachments: [
        { id: "att-9001", name: "IMG_8355.jpeg", kind: "image", url },
      ],
      contentHash: "h-1",
    },
    aulaTarget: null,
    matchedBy: "source_map",
  };
}

describe("Authenticated Aula attachment opener (Android FileProvider + iOS QuickLook)", () => {
  it("recognizes *.aula.dk authenticated media URLs and leaves portal/login/external hosts outside", () => {
    expect(
      isAulaAuthenticatedMediaUrl(
        "https://media-prod.aula.dk/1001/200/demo-invite.jpg",
      ),
    ).toBe(true);
    expect(isAulaAuthenticatedMediaUrl("https://files.aula.dk/a.pdf")).toBe(
      true,
    );
    expect(
      isAulaAuthenticatedMediaUrl(
        "https://www.aula.dk/api/v25/?method=media.get",
      ),
    ).toBe(true);
    expect(
      isAulaAuthenticatedMediaUrl("https://login.aula.dk/simplesaml"),
    ).toBe(false);
    expect(
      isAulaAuthenticatedMediaUrl("https://www.aula.dk/portal/#/indbakke"),
    ).toBe(false);
    expect(
      isAulaAuthenticatedMediaUrl("https://docs.google.com/document/d/123"),
    ).toBe(false);
  });

  it("prefers fresh msgAtts URLs over stale initialAttachments while preserving cached ocrText", async () => {
    const { bridge } = createFakeAulaBridge();
    bridge.aulaHttpRequest = async () => ({
      status: 200,
      body: JSON.stringify({
        status: { code: 0 },
        data: {
          messages: [
            {
              sendDateTime: "2026-11-12T06:21:00Z",
              text: { html: "<p>Invitation</p>" },
              attachments: [
                {
                  id: "att-9001",
                  name: "IMG_8355.jpeg",
                  file: {
                    url: "https://media-prod.aula.dk/179/fresh-url.jpeg?sig=NEW",
                  },
                },
              ],
            },
          ],
        },
      }),
    });

    const res = await fetchThreadMessagesDetail({
      bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      threadId: "9001",
      rawThread: { id: "9001" },
      latestMessage: { sendDateTime: "2026-11-12T06:21:00Z" },
      publishedAt: "2026-11-12T06:21:00Z",
      initialBodyText: "Invitation",
      initialAttachments: [
        {
          id: "att-9001",
          name: "IMG_8355.jpeg",
          kind: "image",
          url: "https://media-prod.aula.dk/179/stale-url.jpeg?sig=OLD",
          ocrText: "Trivselsgruppe 2 inviterer til JULEHYGGE",
        },
      ],
    });
    expect(res.attachments[0]?.url).toBe(
      "https://media-prod.aula.dk/179/fresh-url.jpeg?sig=NEW",
    );
    expect(res.attachments[0]?.ocrText).toBe(
      "Trivselsgruppe 2 inviterer til JULEHYGGE",
    );
  });

  it("refreshes stale thread URL on 403, retries natively, never leaks media-prod.aula.dk to external browser, and keeps Google Docs external", async () => {
    const staleUrl =
      "https://media-prod.aula.dk/1001/200/demo-invite.jpg?sig=OLD";
    const freshUrl =
      "https://media-prod.aula.dk/1001/200/demo-invite.jpg?sig=FRESH";
    const { bridge } = createFakeAulaBridge();
    bridge.aulaHttpRequest = async () => ({
      status: 200,
      body: JSON.stringify({
        status: { code: 0 },
        data: {
          messages: [
            {
              sendDateTime: "2026-11-12T06:21:00Z",
              text: { html: "<p>Invitation</p>" },
              attachments: [
                {
                  id: "att-9001",
                  name: "IMG_8355.jpeg",
                  file: { url: freshUrl },
                },
              ],
            },
          ],
        },
      }),
    });
    const openNative = vi.fn(async (req: { url: string }) =>
      req.url === freshUrl
        ? { ok: true, status: 200 }
        : { ok: false, status: 403, error: "AccessDenied" },
    );
    bridge.openAulaAttachment = openNative;
    const onExt = vi.fn();
    const onDetail = vi.fn();

    const retryOk = await openAulaAttachmentWithRefresh({
      url: staleUrl,
      attId: "att-9001",
      fileName: "IMG_8355.jpeg",
      mimeType: "image/jpeg",
      bridge,
      source: makeThreadSource(staleUrl),
      mode: "live",
      sessionConnected: true,
      apiVersion: 25,
      onOpenExternalUrl: onExt,
      onThreadDetailLoaded: onDetail,
    });
    expect(retryOk).toEqual({ ok: true, refreshed: true });
    expect(openNative.mock.calls.map((c) => c[0].url)).toEqual([
      staleUrl,
      freshUrl,
    ]);
    expect(onDetail).toHaveBeenCalledTimes(1);
    expect(onExt).not.toHaveBeenCalled();

    bridge.openAulaAttachment = vi.fn(async () => ({
      ok: false,
      status: 403,
      error: "Aula afviste adgang til filen",
    }));
    const failRes = await openAulaAttachmentWithRefresh({
      url: staleUrl,
      attId: "att-9001",
      fileName: "IMG_8355.jpeg",
      bridge,
      source: makeThreadSource(staleUrl),
      mode: "live",
      sessionConnected: true,
      apiVersion: 25,
      onOpenExternalUrl: onExt,
    });
    expect(failRes).toEqual({
      ok: false,
      error: "Aula afviste adgang til filen",
    });
    expect(onExt).not.toHaveBeenCalled();

    const docUrl = "https://docs.google.com/document/d/abc/edit";
    await openAulaAttachmentWithRefresh({
      url: docUrl,
      bridge,
      source: makeThreadSource(staleUrl),
      mode: "live",
      sessionConnected: true,
      apiVersion: 25,
      onOpenExternalUrl: onExt,
    });
    expect(onExt).toHaveBeenCalledWith(docUrl);
  });

  it("wires SourceMessageModal 'Åbn fil →' button to openAulaAttachment rather than external browser", async () => {
    const mediaUrl = "https://media-prod.aula.dk/1001/200/demo-invite.jpg";
    const { bridge } = createFakeAulaBridge();
    const openNative = vi.fn(async () => ({ ok: true, status: 200 }));
    bridge.openAulaAttachment = openNative;
    const onOpenUrl = vi.fn();

    class El {
      childNodes: El[] = [];
      parentNode: El | null = null;
      props: Record<string, unknown> = {};
      listeners: Record<string, Array<(e: unknown) => void>> = {};
      onclick: unknown = null;
      constructor(
        public nodeType: number,
        public tagName?: string,
        public data?: string,
      ) {}
      setAttribute = (k: string, v: string) => {
        this.props[k] = v;
      };
      removeAttribute = (k: string) => delete this.props[k];
      insertBefore = (n: El, ref?: El | null) => {
        n.parentNode = this;
        const i = ref ? this.childNodes.indexOf(ref) : -1;
        if (i >= 0) this.childNodes.splice(i, 0, n);
        else this.childNodes.push(n);
        return n;
      };
      removeChild = (n: El) => {
        this.childNodes = this.childNodes.filter((c) => c !== n);
        return n;
      };
      addEventListener = (t: string, fn: (e: unknown) => void) => {
        this.listeners[t] = [...(this.listeners[t] ?? []), fn.bind(this)];
      };
      removeEventListener = () => undefined;
      text = (): string =>
        this.nodeType === 3
          ? (this.data ?? "")
          : this.childNodes.map((c) => c.text()).join("");
      find = (p: (n: El) => boolean): El | null =>
        p(this)
          ? this
          : (this.childNodes.map((c) => c.find(p)).find(Boolean) ?? null);
    }
    const prevRaf = options.requestAnimationFrame;
    vi.stubGlobal("document", {
      createElement: (t: string) => new El(1, t.toUpperCase()),
      createElementNS: (_: string, t: string) => new El(1, t.toUpperCase()),
      createTextNode: (d: string) => new El(3, undefined, d),
    });
    vi.stubGlobal("window", {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
    const root = new El(1, "DIV");
    try {
      render(
        h(SourceMessageModal, {
          source: makeThreadSource(mediaUrl),
          bridge,
          mode: "live",
          sessionConnected: false,
          apiVersion: 25,
          onClose: vi.fn(),
          onJumpToAula: vi.fn(),
          onOpenUrl,
        }),
        root as unknown as Element,
      );
      await new Promise((r) => setTimeout(r, 25));
      const openBtn = root.find(
        (n) => n.tagName === "BUTTON" && n.text().includes("Åbn fil →"),
      );
      expect(openBtn).not.toBeNull();
      expect(openBtn?.listeners.click?.length ?? 0).toBeGreaterThan(0);
      openBtn?.listeners.click?.[0]?.({ type: "click" });
      await new Promise((r) => setTimeout(r, 25));
      expect(openNative).toHaveBeenCalledWith({
        url: mediaUrl,
        fileName: "IMG_8355.jpeg",
        mimeType: "image/jpeg",
      });
      expect(onOpenUrl).not.toHaveBeenCalled();
    } finally {
      render(null, root as unknown as Element);
      options.requestAnimationFrame = prevRaf;
      vi.unstubAllGlobals();
    }
  });

  it("enforces Android/iOS native parity & < 365L cap on SourceMessageModal", () => {
    const rd = (rel: string) => readFileSync(resolve(MOBILE_ROOT, rel), "utf8");
    expect(
      rd("src/components/SourceMessageModal.tsx").split("\n").length,
    ).toBeLessThan(365);
    expect(
      rd("android/app/src/main/java/dk/taskero/app/MainActivity.kt").split("\n")
        .length,
    ).toBeLessThan(400);
    expect(
      rd("android/app/src/main/java/dk/taskero/app/TaskeroJsInterface.kt"),
    ).toContain('"openAulaAttachment"');
    expect(
      rd("android/app/src/main/java/dk/taskero/app/AttachmentOpener.kt"),
    ).toContain("FileProvider.getUriForFile");
    expect(rd("ios/Taskero/Services/TaskeroBridgeDispatcher.swift")).toContain(
      '"openAulaAttachment"',
    );
    expect(rd("ios/Taskero/UI/AttachmentPreviewSheet.swift")).toContain(
      "QLPreviewController",
    );
    expect(rd("ios/Taskero/UI/TaskeroWebViewHost.swift")).toContain(
      "func openAttachmentPreview",
    );
    expect(rd("ios/Taskero/TaskeroApp.swift")).toContain(
      "QuickLookPreviewSheet",
    );
  });
});
