import type { ExtractedAction } from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  dedupeSoftManualActions,
  parseHydratedState,
  saveLocalStateOnly,
} from "../src/aula/sync-state-persistence.ts";
import { createAnonContext, scrubText } from "../src/auth/bundle-anonymizer.ts";
import {
  collectInlineSignatureNames,
  scrubInlineSignatures,
} from "../src/auth/bundle-signature-scrub.ts";
import { ActionCard } from "../src/components/ActionCard.tsx";
import { OverblikHeroCard } from "../src/components/OverblikHeroCard.tsx";
import type { UgeplanDocument } from "../src/types.ts";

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

describe("Build 35 S.U.-frist UI, manualActions soft dedup & appositive PII scrub", () => {
  it("shows S.U. senest / Frist before Afholdes in ActionCard and (afholdes dd/mm) in OverblikHeroCard", () => {
    const baseHandlers = {
      copiedBox: null,
      onCheck: vi.fn(),
      onCopyMobilePay: vi.fn(),
      onOpenUrl: vi.fn(),
    };
    const rsvpAct = mkAct({
      id: "rsvp-1",
      child: "Sofie",
      type: "foedselsdag",
      title: "Fødselsdag – Mikkel",
      date: "2026-12-19",
      deadline: "2026-12-04",
      rsvpPhone: "12345678",
    });
    const rsvpHtml = renderToString(
      h(ActionCard, { action: rsvpAct, ...baseHandlers }),
    );
    expect(rsvpHtml).toContain("S.U. senest 4/12");
    expect(rsvpHtml).toContain("Afholdes 19/12");
    expect(rsvpHtml.indexOf("S.U. senest 4/12")).toBeLessThan(
      rsvpHtml.indexOf("Afholdes 19/12"),
    );

    const payAct = mkAct({
      id: "pay-1",
      child: "Sofie",
      type: "betaling",
      title: "Turgebyr til teater",
      date: "2026-12-19",
      deadline: "2026-12-04",
      quote: "Betal 50 kr. senest 4/12.",
    });
    const payHtml = renderToString(
      h(ActionCard, { action: payAct, ...baseHandlers }),
    );
    expect(payHtml).toContain("Frist 4/12");
    expect(payHtml).toContain("Afholdes 19/12");
    expect(payHtml.indexOf("Frist 4/12")).toBeLessThan(
      payHtml.indexOf("Afholdes 19/12"),
    );

    const heroHtml = renderToString(
      h(OverblikHeroCard, {
        todayIso: "2026-12-03",
        showTomorrow: true,
        focusIsoOverride: "2026-12-04",
        pendingActions: [rsvpAct, payAct],
        doneCount: 0,
        presence: [],
        onOpenIntake: vi.fn(),
      }),
    );
    expect(heroHtml).toContain("S.U. senest (afholdes 19/12)");
    expect(heroHtml).toContain("Frist (afholdes 19/12)");
  });

  it("softly deduplicates duplicate photo manualActions on hydration and persistence into the richest entry", () => {
    const sparseOld = mkAct({
      id: "scan-old",
      source: "photo",
      type: "foedselsdag",
      date: "2026-12-19",
      deadline: "2026-12-04",
      title: "Fødselsdag",
      rsvpPhone: "12345678",
    });
    const richNew = mkAct({
      id: "scan-new",
      source: "photo",
      type: "foedselsdag",
      date: "2026-12-19",
      deadline: "2026-12-04",
      child: "Sofie",
      title: "Fødselsdag – Mikkel",
      timePlace: "kl. 14:00, Birkestien 14",
    });
    const otherChild = mkAct({
      id: "scan-other-child",
      source: "photo",
      type: "foedselsdag",
      date: "2026-12-19",
      deadline: "2026-12-04",
      child: "Hanne",
      title: "Fødselsdag – Mikkel",
    });

    const collapsed = dedupeSoftManualActions([sparseOld, richNew, otherChild]);
    expect(collapsed).toHaveLength(2);
    expect(collapsed[0]).toMatchObject({
      id: "scan-new",
      child: "Sofie",
      title: "Fødselsdag – Mikkel",
      timePlace: "kl. 14:00, Birkestien 14",
      rsvpPhone: "12345678",
    });
    expect(collapsed[1]?.id).toBe("scan-other-child");

    const baseState = buildDemoState(TODAY);
    const serialized = JSON.stringify({
      ...baseState,
      mode: "live",
      manualActions: [sparseOld, richNew],
      actions: [sparseOld, richNew],
    });
    const hydrated = parseHydratedState(serialized);
    expect(hydrated?.manualActions).toHaveLength(1);
    expect(hydrated?.manualActions[0]?.id).toBe("scan-new");
    expect(hydrated?.actions.some((a) => a.id === "scan-old")).toBe(false);

    const store = new Map<string, string>();
    const g = globalThis as Record<string, unknown>;
    const prevLs = g.localStorage;
    g.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
    };
    try {
      saveLocalStateOnly({
        ...baseState,
        manualActions: [sparseOld, richNew],
      });
      const saved = JSON.parse(
        store.get("taskero_mobile_state_v1") ?? "{}",
      ) as { manualActions?: ExtractedAction[] };
      expect(saved.manualActions).toHaveLength(1);
      expect(saved.manualActions?.[0]?.id).toBe("scan-new");
    } finally {
      g.localStorage = prevLs;
    }
  });

  it("collects and scrubs appositive adult/teacher names without false positives", () => {
    const prose = [
      "Klassens musiklærer, Mikkel, kommer i morgen.",
      "Poul, vores skolefrivillig, hjælper i værkstedet.",
      "Vi får besøg af Hanne fra KCL og senere Hanne, som kommer fra KCL.",
      "Vores støttepædagog, Sofie Lind, og vikar, Mads, er med.",
      "Billeder fra Skovturen, Nyt fra SFO og Besked fra Kontoret.",
    ].join("\n");

    const collected = collectInlineSignatureNames(prose);
    for (const name of ["Mikkel", "Poul", "Hanne", "Sofie Lind", "Mads"]) {
      expect(collected).toContain(name);
    }
    for (const safe of ["Billeder", "Nyt", "Besked"]) {
      expect(collected).not.toContain(safe);
    }

    let nextIdx = 0;
    const map = new Map<string, string>();
    const resolve = (n: string) => {
      const hit = map.get(n);
      if (hit) return hit;
      nextIdx += 1;
      const tok = `Person ${nextIdx}`;
      map.set(n, tok);
      return tok;
    };
    const scrubbed = scrubInlineSignatures(prose, resolve);
    expect(scrubbed).toContain(
      `Klassens musiklærer, ${map.get("Mikkel")}, kommer i morgen.`,
    );
    expect(scrubbed).toContain(
      `${map.get("Poul")}, vores skolefrivillig, hjælper`,
    );
    expect(scrubbed).toContain(`${map.get("Hanne")} fra KCL`);
    expect(scrubbed).toContain(`${map.get("Hanne")}, som kommer fra KCL`);
    expect(scrubbed).toContain(
      `Vores støttepædagog, ${map.get("Sofie Lind")}, og vikar, ${map.get("Mads")}, er med.`,
    );
    expect(new Set(map.values()).size).toBe(5);
    expect(scrubbed).toContain(
      "Billeder fra Skovturen, Nyt fra SFO og Besked fra Kontoret.",
    );
    for (const leaked of ["Mikkel", "Poul", "Hanne", "Sofie Lind", "Mads"]) {
      expect(scrubbed).not.toContain(leaked);
    }

    const demo = buildDemoState(TODAY);
    demo.ugeplaner[0] = {
      ...(demo.ugeplaner[0] as UgeplanDocument),
      plainText: prose,
      sections: [{ heading: "Ugebrev", body: prose }],
    };
    const ctx = createAnonContext(demo, true);
    const anonText = scrubText(
      ctx,
      "Vi talte med Mikkel, og Hanne kommer fra KCL sammen med Poul, vores skolefrivillig. Billeder fra Skovturen er klar.",
    );
    expect(anonText).not.toContain("Mikkel");
    expect(anonText).not.toContain("Hanne");
    expect(anonText).not.toContain("Poul");
    expect(anonText).toContain("Billeder fra Skovturen");
  });
});
