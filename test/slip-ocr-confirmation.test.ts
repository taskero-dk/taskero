import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { extractAttachmentOcrText } from "../src/aula/share-intake.ts";
import {
  combineTimeAndAddress,
  commitConfirmedSlipActions,
  extractSlipDrafts,
  splitTimeAndAddress,
} from "../src/aula/slip-draft.ts";
import { buildCalendarEventsFromState } from "../src/aula/sync-engine.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { AulaAttachment, CalendarUpsertItem } from "../src/types.ts";
import { resolveSlipAccess } from "../src/useSlipIntake.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-28";

describe("splitTimeAndAddress og combineTimeAndAddress", () => {
  it("adskiller klokkeslæt og adresse fra danske formater og samler pænt igen", () => {
    expect(
      splitTimeAndAddress("kl. 14:00 - 17:00 · Skovvej 12, 2800 Lyngby"),
    ).toEqual({
      timeText: "kl. 14:00 - 17:00",
      address: "Skovvej 12, 2800 Lyngby",
    });

    expect(splitTimeAndAddress("14.30-16.30, Solbærvej 8")).toEqual({
      timeText: "14.30-16.30",
      address: "Solbærvej 8",
    });

    expect(splitTimeAndAddress("kl. 09:00")).toEqual({
      timeText: "kl. 09:00",
      address: "",
    });

    expect(splitTimeAndAddress("Birkehøj Hallen")).toEqual({
      timeText: "",
      address: "Birkehøj Hallen",
    });

    const combined = combineTimeAndAddress(
      "kl. 14:00 - 17:00",
      "Skovvej 12, 2800 Lyngby",
    );
    expect(combined).toBe("kl. 14:00 - 17:00 · Skovvej 12, 2800 Lyngby");
    expect(splitTimeAndAddress(combined)).toEqual({
      timeText: "kl. 14:00 - 17:00",
      address: "Skovvej 12, 2800 Lyngby",
    });
  });
});

describe("extractSlipDrafts", () => {
  it("udtrækker fødselsdagsseddel til redigerbart udkast uden at røre state", async () => {
    const stateBefore = buildDemoState(TODAY);
    const snapshotIds = stateBefore.actions.map((a) => a.id);
    const { bridge } = createFakeAulaBridge();
    const slipText =
      "Noahs 8 års fødselsdag lørdag d. 5/12 kl. 14:00 - 17:00\nAdresse: Skovvej 12\nSU senest 1/12 på 20304050";

    const res = await extractSlipDrafts({
      bridge,
      text: slipText,
      child: "Emil",
      todayIso: TODAY,
      useGemma: false,
    });

    expect(res.fallbackBlankUsed).toBe(false);
    expect(res.engineLabel).toBe("Dansk Hybrid-motor");
    expect(res.drafts.length).toBeGreaterThanOrEqual(1);
    const first = res.drafts[0];
    expect(first).toBeDefined();
    expect(first?.type).toBe("foedselsdag");
    expect(first?.date).toBe("2026-12-05");
    expect(first?.deadline).toBe("2026-12-01");
    expect(first?.timeText).toContain("14:00");
    expect(first?.address).toContain("Skovvej 12");
    expect(first?.rsvpPhone).toBe("20304050");
    expect(stateBefore.actions.map((a) => a.id)).toEqual(snapshotIds);
  });

  it("returnerer forudfyldt kladde uden dato ved krøllet seddel uden dato eller opgaveord", async () => {
    const { bridge } = createFakeAulaBridge();
    const crumpled = "Husk gummistøvler\nSted: Skovhytten";

    const res = await extractSlipDrafts({
      bridge,
      text: crumpled,
      child: "Freja",
      todayIso: TODAY,
      useGemma: false,
    });

    expect(res.drafts).toHaveLength(1);
    expect(res.drafts[0]?.date).toBeNull();
    expect(res.drafts[0]?.address).toBe("Skovhytten");
    expect(res.drafts[0]?.child).toBe("Freja");
    expect(res.drafts[0]?.title.length).toBeGreaterThan(0);

    const noCueRes = await extractSlipDrafts({
      bridge,
      text: "Klassetur udgår\nSted: Skovhytten",
      todayIso: TODAY,
      useGemma: false,
    });
    expect(noCueRes.fallbackBlankUsed).toBe(true);
    expect(noCueRes.drafts).toHaveLength(1);
    expect(noCueRes.drafts[0]?.address).toBe("Skovhytten");
    expect(noCueRes.drafts[0]?.date).toBeNull();
  });

  it("falder tilbage til Dansk Hybrid-motor hvis lokal Gemma fejler", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const failingBridge: TaskeroBridge = {
      ...base,
      getDeviceInfo: async () => ({
        ramGb: 6,
        modelPath: "/models/gemma.litertlm",
        sdkInt: 34,
        hasCalendarPerm: true,
        hasNotificationPerm: true,
      }),
      runLocalGemmaPrompt: async () => {
        throw new Error("OOM");
      },
    };

    const res = await extractSlipDrafts({
      bridge: failingBridge,
      text: "Svømmetøj fredag 4/12",
      todayIso: TODAY,
    });

    expect(res.engineLabel).toBe("Dansk Hybrid-motor");
    expect(res.drafts.length).toBeGreaterThanOrEqual(1);
    expect(res.drafts[0]?.date).toBe("2026-12-04");
  });
});

describe("commitConfirmedSlipActions", () => {
  it("gemmer brugerens rettelser, opdaterer smsRsvpHref, kalender og widget", async () => {
    const { bridge: base, widgetPayloads } = createFakeAulaBridge();
    const calendarCalls: Array<{
      calendarId: string;
      events: CalendarUpsertItem[];
    }> = [];
    const bridge: TaskeroBridge = {
      ...base,
      syncActionsToCalendar: async (req) => {
        calendarCalls.push(req);
        return { ok: true, upserted: req.events.length, updated: 0 };
      },
    };

    const state = {
      ...buildDemoState(TODAY),
      autoCalendarSync: true,
      selectedCalendarId: "cal-taskero",
    };

    const extracted = await extractSlipDrafts({
      bridge,
      text: "Fødselsdag hos Noah 5/12 kl. 14:00 på Skovvej 12 · 150 kr MobilePay 9876XY · SU 20304050",
      todayIso: TODAY,
      useGemma: false,
    });
    const draft = extracted.drafts[0];
    expect(draft).toBeDefined();
    if (!draft) return;

    const edited = {
      ...draft,
      title: "Emils bowling-fødselsdag",
      date: "2026-12-06",
      deadline: "2026-12-02",
      timeText: "kl. 15:00 - 17:30",
      address: "Bowlingvej 42, 2800 Lyngby",
      rsvpPhone: "21222324",
      amountDkk: "175",
      mobilePayBox: "4321AB",
      child: "Freja",
    };

    const { nextState, added } = await commitConfirmedSlipActions({
      state,
      bridge,
      drafts: [edited],
      todayIso: TODAY,
    });

    expect(added).toHaveLength(1);
    const saved = added[0];
    expect(saved?.title).toBe("Emils bowling-fødselsdag");
    expect(saved?.date).toBe("2026-12-06");
    expect(saved?.deadline).toBe("2026-12-02");
    expect(saved?.timePlace).toBe(
      "kl. 15:00 - 17:30 · Bowlingvej 42, 2800 Lyngby",
    );
    expect(saved?.amountDkk).toBe(175);
    expect(saved?.mobilePayBox).toBe("4321AB");
    expect(saved?.rsvpPhone).toBe("21222324");
    expect(saved?.child).toBe("Freja");
    expect(saved?.smsRsvpHref).toContain("21222324");

    expect(nextState.manualActions.some((a) => a.id === saved?.id)).toBe(true);
    expect(nextState.actions.some((a) => a.id === saved?.id)).toBe(true);
    expect(nextState.diagnostics.logLines[0]).toContain("Bekræftede seddel");

    const calEvents = buildCalendarEventsFromState(nextState);
    const createdEvent = calEvents.find(
      (ev) => ev.externalId === `taskero:${saved?.id}`,
    );
    expect(createdEvent?.location).toBe(
      "kl. 15:00 - 17:30 · Bowlingvej 42, 2800 Lyngby",
    );
    expect(widgetPayloads.length).toBeGreaterThanOrEqual(1);
    expect(calendarCalls).toHaveLength(1);
    expect(calendarCalls[0]?.calendarId).toBe("cal-taskero");
  });

  it("opdaterer kun in-memory state i demoOnly uden kalender- eller widget-kald", async () => {
    const { bridge: base, widgetPayloads } = createFakeAulaBridge();
    const calendarCalls: Array<{
      calendarId: string;
      events: CalendarUpsertItem[];
    }> = [];
    const bridge: TaskeroBridge = {
      ...base,
      syncActionsToCalendar: async (req) => {
        calendarCalls.push(req);
        return { ok: true, upserted: req.events.length, updated: 0 };
      },
    };

    const state = {
      ...buildDemoState(TODAY),
      autoCalendarSync: true,
      selectedCalendarId: "cal-taskero",
    };

    const extracted = await extractSlipDrafts({
      bridge,
      text: "Skovtur fredag kl. 09:00 ved Dyrehaven. Husk madpakke.",
      todayIso: TODAY,
      useGemma: false,
    });
    expect(extracted.drafts.length).toBeGreaterThanOrEqual(1);

    const { nextState, added } = await commitConfirmedSlipActions({
      state,
      bridge,
      drafts: extracted.drafts,
      todayIso: TODAY,
      demoOnly: true,
    });

    expect(added.length).toBeGreaterThanOrEqual(1);
    expect(nextState.actions.some((a) => a.id === added[0]?.id)).toBe(true);
    expect(calendarCalls).toHaveLength(0);
    expect(widgetPayloads).toHaveLength(0);
  });
});

describe("resolveSlipAccess", () => {
  it("tillader demoOnly i demo-visning uden at kalde requireEntitlement, og kræver konto ellers", () => {
    let requireCalls = 0;
    expect(
      resolveSlipAccess({
        isEntitled: () => false,
        isDemoPreview: () => true,
        requireEntitlement: () => {
          requireCalls += 1;
          return false;
        },
      }),
    ).toEqual({ allowed: true, demoOnly: true });
    expect(requireCalls).toBe(0);

    expect(
      resolveSlipAccess({
        isEntitled: () => false,
        isDemoPreview: () => false,
        requireEntitlement: () => {
          requireCalls += 1;
          return false;
        },
      }),
    ).toEqual({ allowed: false, demoOnly: false });
    expect(requireCalls).toBe(1);

    expect(
      resolveSlipAccess({
        isEntitled: () => true,
        isDemoPreview: () => false,
        requireEntitlement: () => {
          requireCalls += 1;
          return true;
        },
      }),
    ).toEqual({ allowed: true, demoOnly: false });
    expect(requireCalls).toBe(1);
  });
});

describe("extractAttachmentOcrText", () => {
  it("udtrækker bilagstekst uden at mutere state og bruger cache hvis den findes", async () => {
    let ocrCalls = 0;
    const { bridge: base } = createFakeAulaBridge();
    const bridge: TaskeroBridge = {
      ...base,
      extractImageOrPdfText: async (req) => {
        ocrCalls += 1;
        return base.extractImageOrPdfText(req);
      },
    };

    const freshAtt: AulaAttachment = {
      id: "att-1",
      name: "klassekasse.pdf",
      kind: "pdf",
      url: "https://www.aula.dk/files/klassekasse.pdf",
    };
    const r1 = await extractAttachmentOcrText(bridge, freshAtt);
    expect(r1).toEqual({
      ok: true,
      text: "Klassekasse: 150 kr. overføres til MobilePay 9876XY",
    });
    expect(ocrCalls).toBe(1);

    const cachedAtt: AulaAttachment = {
      ...freshAtt,
      ocrText: "  Allerede læst seddel  ",
    };
    const r2 = await extractAttachmentOcrText(bridge, cachedAtt);
    expect(r2).toEqual({ ok: true, text: "Allerede læst seddel" });
    expect(ocrCalls).toBe(1);

    const failBridge: TaskeroBridge = {
      ...bridge,
      extractImageOrPdfText: async () => ({
        ok: false,
        text: "",
        pages: 0,
        engine: "mlkit",
        error: "Tom side",
      }),
    };
    const r3 = await extractAttachmentOcrText(failBridge, freshAtt);
    expect(r3).toEqual({ ok: false, error: "Tom side" });
  });
});
