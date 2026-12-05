import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  formatAttachmentLabel,
  normalizeSourceBodyText,
  resolveActionSource,
  resolveLunchMenuSource,
  type SourceMessageView,
} from "../src/aula/source-message-lookup.ts";
import { buildThreadView } from "../src/aula/source-message-types.ts";
import { LunchMenusList } from "../src/components/OverblikSuppressedAndMenus.tsx";
import { SourceMessageModal } from "../src/components/SourceMessageModal.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

function makeSource(
  overrides: Partial<SourceMessageView> = {},
): SourceMessageView {
  return {
    kind: "post",
    sourceKey: "post:menu-48",
    title: "Menuplan uge 48",
    senderOrAuthor: "Birkehøj Madbod",
    institution: "Solstuen SFO",
    childName: "Emil",
    cohortBadges: ["Solstuen"],
    publishedAt: "2026-11-27T07:30:00+01:00",
    bodyText: "Se vedhæftet menu",
    attachments: [],
    googleDocLinks: [],
    aulaTarget: null,
    matchedBy: "id",
    ...overrides,
  };
}

function renderModal(
  source: SourceMessageView,
  onOpenUrl = vi.fn(),
  onScanAttachment?: (
    att: SourceMessageView["attachments"][number],
  ) => Promise<void>,
): string {
  const { bridge } = createFakeAulaBridge();
  return renderToString(
    h(SourceMessageModal, {
      source,
      bridge,
      mode: "demo",
      sessionConnected: false,
      apiVersion: 25,
      onClose: vi.fn(),
      onJumpToAula: vi.fn(),
      onOpenUrl,
      onScanAttachment,
    }),
  );
}

describe("SourceMessageModal & Menu UX readability and tap cards", () => {
  it("normalizes stretched NBSP, tabs, and tabular multi-space runs while keeping paragraphs", () => {
    const raw =
      "Uge\u00a0\u00a048\u200b\r\n" +
      "Mandag:\u00a0\u00a0\u00a0\u00a0Kylling\u00a0i\u00a0karry\t\tTirsdag:   Fiskefrikadeller\n\n\n\n" +
      "Fredag:&nbsp;&nbsp;Salatbar   lukket  \u00a0";
    expect(normalizeSourceBodyText(raw)).toBe(
      "Uge 48\n" +
        "Mandag: Kylling i karry Tirsdag: Fiskefrikadeller\n\n" +
        "Fredag: Salatbar lukket",
    );

    expect(formatAttachmentLabel("Menu%20uge\u00a0\u00a048.pdf")).toBe(
      "Menu uge 48.pdf",
    );
    expect(formatAttachmentLabel("  \u00a0 ")).toBe("Vedhæftet fil");

    const fallbackView = resolveLunchMenuSource(
      { posts: [], threads: [], children: [], attachmentTextCache: {} },
      {
        title: "Madplan\u00a0\u00a0uge 49",
        institution: "Solstuen SFO",
        summary: "Se\u00a0\u00a0vedhæftet\u00a0\u00a0menu\n\nTirsdag:   Suppe",
        publishedAt: "2026-11-27T08:00:00+01:00",
      },
    );
    expect(fallbackView.kind).toBe("menu_note");
    expect(fallbackView.title).toBe("Madplan uge 49");
    expect(fallbackView.bodyText).toBe("Se vedhæftet menu\n\nTirsdag: Suppe");
  });

  it("renders comfortable 15px left-aligned body/OCR text with zero tiny 10px/11px blocks", () => {
    const html = renderModal(
      makeSource({
        bodyText:
          "Mandag:\u00a0\u00a0\u00a0Kylling i karry\n\nTirsdag:   Rugbrød med fisk",
        attachments: [
          {
            id: "att-ocr",
            name: "Menuplan_uge_48.pdf",
            kind: "pdf",
            url: "https://www.aula.dk/files/menu48.pdf",
            ocrText: "Onsdag:\u00a0\u00a0\u00a0Pasta   bolognese",
          },
        ],
      }),
    );

    expect(html).toContain("text-[15px]");
    expect(html).toContain("leading-relaxed");
    expect(html).toContain("text-left");
    expect(html).toContain("tracking-normal");
    expect(html).toContain("break-words");
    expect(html).toContain("flex-wrap items-start gap-2");
    expect(html).toContain("Mandag: Kylling i karry");
    expect(html).toContain("Onsdag: Pasta bolognese");
    expect(html).not.toContain("\u00a0");
    expect(html).not.toContain("text-[10px]");
    expect(html).not.toContain("text-[11px]");
  });

  it("renders prominent full-width min-h-[52px] tap cards for files, Google Docs, and inline links", () => {
    const html = renderModal(
      makeSource({
        bodyText:
          "Se vedhæftet menu eller åbn her: https://skolemad.dk/files/menu-extra.pdf",
        attachments: [
          {
            id: "att-1",
            name: "Vintermenu_Solstuen_SFO_2026_uge_48_langt_filnavn.pdf",
            kind: "pdf",
            url: "https://www.aula.dk/files/vintermenu.pdf",
            ocrText: "Lang OCR-tekst der ikke må skjule vedhæftningen.",
          },
        ],
        googleDocLinks: [
          "https://docs.google.com/document/d/1abcXYZ/edit?usp=sharing",
        ],
      }),
    );

    expect(html).toContain(
      "flex w-full items-center justify-between gap-3 rounded-xl border",
    );
    expect(html).toContain("p-3.5");
    expect(html).toContain("min-h-[52px]");
    expect(html).toContain("text-sm font-semibold");
    expect(html).toContain("line-clamp-2");
    expect(html).toContain("Åbn fil →");
    expect(html).toContain("Åbn dokument →");
    expect(html).toContain("menu-extra.pdf");
    expect(html).toContain("<svg");
    expect(html).not.toContain("max-w-[170px] truncate");

    // Attachment tap card must appear before OCR text so users never scroll past OCR walls
    expect(html.indexOf("Åbn fil →")).toBeLessThan(html.indexOf("OCR-uddrag"));
  });

  it("surfaces attachment cards at the very top for menu_note and empty-body posts", () => {
    const menuNoteHtml = renderModal(
      makeSource({
        kind: "menu_note",
        bodyText: "Se vedhæftet menu for denne uge",
        attachments: [
          {
            id: "att-menu",
            name: "madplan-uge-48.jpg",
            kind: "image",
            url: "https://www.aula.dk/files/madplan.jpg",
          },
        ],
      }),
    );
    expect(menuNoteHtml.indexOf("madplan-uge-48.jpg")).toBeLessThan(
      menuNoteHtml.indexOf("Se vedhæftet menu for denne uge"),
    );

    const emptyBodyHtml = renderModal(
      makeSource({
        kind: "post",
        bodyText: "   \u00a0  ",
        attachments: [
          {
            id: "att-only",
            name: "menu.pdf",
            kind: "pdf",
            url: "https://www.aula.dk/files/menu.pdf",
          },
        ],
      }),
    );
    expect(emptyBodyHtml).toContain("menu.pdf");
    expect(emptyBodyHtml).toContain("Åbn fil →");
    expect(emptyBodyHtml).not.toContain("Ingen brødtekst i den gemte besked.");
  });

  it("normalizes Overblik LunchMenusList preview text and uses readable text-sm typography", () => {
    const listHtml = renderToString(
      h(LunchMenusList, {
        lunchMenus: [
          {
            postId: "p-1",
            title: "Menuplan\u00a0\u00a0uge 48",
            institution: "Solstuen SFO",
            summary:
              "Mandag:\u00a0\u00a0\u00a0Kylling   i karry · Tirsdag:\tFiskefrikadeller",
            publishedAt: "2026-11-27T07:30:00+01:00",
          },
        ],
        onOpenMenu: vi.fn(),
      }),
    );
    expect(listHtml).toContain("Menuplan uge 48 (Solstuen SFO)");
    expect(listHtml).toContain(
      "Mandag: Kylling i karry · Tirsdag: Fiskefrikadeller",
    );
    expect(listHtml).toContain("text-sm leading-relaxed");
    expect(listHtml).toContain("text-left");
    expect(listHtml).not.toContain("\u00a0");

    const threadView = buildThreadView(
      {
        threadId: "th-menu-1",
        latestMessageId: "m-1",
        subject: "Madplan\u00a0\u00a0uge 49",
        sender: "Køkkenet",
        publishedAt: "2026-11-27T08:00:00+01:00",
        bodyText:
          "Se\u00a0\u00a0listen her: https://docs.google.com/document/d/abc123/edit",
        isSensitive403: false,
        unreadInAula: false,
        actionable: false,
        takeaway: "Madplan",
        isMenu: true,
        attachments: [],
        contentHash: "h1",
      },
      [],
      "id",
      "ALL",
    );
    expect(threadView.title).toBe("Madplan uge 49");
    expect(threadView.googleDocLinks).toEqual([
      "https://docs.google.com/document/d/abc123/edit",
    ]);
  });

  it("opens saved photo slip sources, focuses deadline ?? date, and surfaces child-filter notice", () => {
    const state = buildDemoState("2026-12-04");
    const baseAct = {
      child: "Freja",
      source: "photo" as const,
      timePlace: null,
      rsvpPhone: null,
      mobilePayBox: null,
      amountDkk: null,
      url: null,
      title: "Tur",
      prepLeadDays: 1,
      smsRsvpHref: null,
    };
    const photoSrc = resolveActionSource(
      state,
      {
        ...baseAct,
        id: "ph-9",
        date: "2026-12-09",
        deadline: null,
        type: "husk",
        quote: "Husk regntøj.",
      },
      "ALL",
    );
    expect(photoSrc?.sourceKey).toBe("photo:ph-9");
    expect(photoSrc?.senderOrAuthor).toBe("Indscannet papirseddel");

    const dlSrc = resolveActionSource(
      state,
      {
        ...baseAct,
        id: "dl-9",
        date: "2026-12-12",
        deadline: "2026-12-05",
        type: "svarfrist",
        quote: "Svar",
      },
      "ALL",
    );
    expect(dlSrc?.focusDate).toBe("2026-12-05");

    const noop = () => undefined;
    const html = renderToString(
      h(SourceMessageModal, {
        source: makeSource({
          aulaTarget: {
            subTab: "indbakke",
            focusKey: "post:p1",
            includeAllInInbox: false,
            includeSharedInInbox: false,
            nextSelectedChild: "ALL",
          },
        }),
        bridge: createFakeAulaBridge().bridge,
        mode: "demo",
        sessionConnected: false,
        apiVersion: 25,
        onClose: noop,
        onJumpToAula: noop,
        onOpenUrl: noop,
      }),
    );
    expect(html).toContain("Skifter børnefilter til Alle børn");
  });
});
