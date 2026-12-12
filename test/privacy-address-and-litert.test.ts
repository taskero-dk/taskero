import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSyncChunkTelemetry,
  extractChunkWithCache,
} from "../src/aula/chunk-extractor.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { buildBenchmarkBundlePayload } from "../src/auth/benchmark-bundle.ts";
import {
  APP_VERSION,
  APP_VERSION_CODE,
  buildActionReportTarget,
} from "../src/auth/beta-feedback-api.ts";
import { buildBetaReportSubmissionFields } from "../src/auth/beta-report-telemetry.ts";
import { scrubDanishAddressesAndPostalCodes } from "../src/auth/bundle-address-scrub.ts";
import { createAnonContext, scrubText } from "../src/auth/bundle-anonymizer.ts";
import {
  makePiiTestAction,
  TEST_TODAY,
} from "./learning-telemetry-fixtures.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Build 31 privacy scrubber (Danish addresses, postal codes, greetings) & LiteRT-LM fixes", () => {
  it("redacts 1-word and 2-word Danish street addresses with house numbers without false positives", () => {
    const sample = [
      "Mødested: Skovvej 12 og Birketoften 8.",
      "Søndergade 4B, 2. th eller Nørreallé 14A, st. tv.",
      "Sankt Thomasvej 12, Store Kongensgade 4, Gl. Kongevej 10.",
      "Sankt Annæ Plads 10, Øster Allé 14, Møllestrædet 7.",
      "Klostervænget 5, Engparken 3, Lyngbakken 9, Rådhuspladsen 1, Kultorvet 4.",
      "Skovstien 2, Vestervang 6, Sønderløkken 11, Kornmarken 10, Solhaven 15, Møllegården 3.",
      "På Skovvej 12, 3. december.",
    ].join("\n");

    const scrubbed = scrubDanishAddressesAndPostalCodes(sample);
    for (const leaked of "Skovvej|Birketoften|Søndergade|Nørreallé|Thomasvej|Kongensgade|Kongevej|Annæ Plads|Øster Allé|Møllestrædet|Klostervænget|Engparken|Lyngbakken|Rådhuspladsen|Kultorvet|Skovstien|Vestervang|Sønderløkken|Kornmarken|Solhaven|Møllegården".split(
      "|",
    )) {
      expect(scrubbed).not.toContain(leaked);
    }
    expect(scrubbed).toContain("På [adresse], 3. december.");

    const safePhrases = [
      "Vi går ad en sti 2 gange om ugen.",
      "Der er en vej 12 km væk, vi leger i haven 2 timer og på marken 3 timer.",
      "På vejen 2 gange mødte vi Skovvej uden husnummer.",
      "Alle 12 børn skal have madpakke med.",
      "Mark 2 år og Have 2 æbler med i tasken.",
    ].join("\n");
    expect(scrubDanishAddressesAndPostalCodes(safePhrases)).toBe(safePhrases);
  });

  it("redacts Danish 4-digit postal codes + cities while strictly preserving 2020-2039 calendar/school years", () => {
    const input = [
      "Adresse: Skovvej 12, 2600 Glostrup · tlf. 20 30 40 50",
      "DK-2800 Kgs. Lyngby og 2100 København Ø og 2400 København NV",
      "8000 Aarhus C, 2660 Brøndby Strand, 4000 Roskilde.",
      "2800 Lyngby\nMandag er der tur.",
      "2800 Lyngby Mandag kl. 9.",
      "Jul 2026 December · 2026 Mandag · 2025 Januar · 2027 Søndag",
      "2026 Klasse 0.A · 2026 Klasse 5.X · 2026 Aula · 2026 Uge 48 · 2026 SFO · 2026 SFO-plan",
      "Dato 2026-12-03 og 1000 Tak for hjælpen!",
    ].join("\n");

    const state = buildDemoState(TEST_TODAY);
    const ctx = createAnonContext(state, true);
    const out = scrubText(ctx, input);

    for (const leaked of "Skovvej|2600 Glostrup|2800 Kgs. Lyngby|2100 København Ø|2400 København NV|8000 Aarhus C|2660 Brøndby Strand|4000 Roskilde|20 30 40 50".split(
      "|",
    )) {
      expect(out).not.toContain(leaked);
    }
    expect(out).toContain("[adresse], [postnr by] · tlf. [tlf]");
    expect(out).toContain("[postnr by].");
    expect(out).toContain("[postnr by]\nMandag er der tur.");
    expect(out).toContain("[postnr by] Mandag kl. 9.");
    for (const kept of "2026 December|2026 Mandag|2025 Januar|2027 Søndag|2026 Klasse [KLASSE_1]|2026 Klasse 5.X|2026 Aula|2026 Uge 48|2026 SFO|2026 SFO-plan|2026-12-03|1000 Tak".split(
      "|",
    )) {
      expect(out).toContain(kept);
    }
    expect(scrubText(ctx, out)).toBe(out);
  });

  it("redacts Kære <Name/Initials> and trailing surnames after Person N while keeping generic greetings", () => {
    const base = buildDemoState(TEST_TODAY);
    const th0 = base.threads[0];
    if (!th0) throw new Error("Missing demo thread");
    const state = {
      ...base,
      threads: [
        {
          ...th0,
          sender: "Mette",
          bodyText:
            "Kære AL\nKære Sofie, så er det fest!\nKære MKS!\nMange hilsner\nMette Vestergaard",
        },
      ],
    };
    const ctx = createAnonContext(state, true);

    const scrubbed = scrubText(
      ctx,
      [
        "Kære AL",
        "Kære MKS,",
        "Kære Sofie, så er det fest!",
        "Kære Sofie Holm!",
        "Kære Emil",
        "Kære forældre",
        "Kære alle",
        "Kære elever",
        "Kære børn og forældre",
        "Kære familie",
        "Kære lærere",
        "Kære pædagoger",
        "Kære 0.A",
        "Kh. Person 1 Holm",
        "Kontakt Person 1 Møllergaard i dag",
        "Hilsen Emil Hansen",
        "Person 1 Dansk",
      ].join("\n"),
    );

    for (const expected of [
      "Kære [Person]\n",
      "Kære [Person],\n",
      "Kære [Person], så er det fest!",
      "Kære [Person]!",
      "Kære Barn A",
      "Kære forældre",
      "Kære alle",
      "Kære elever",
      "Kære børn og forældre",
      "Kære familie",
      "Kære lærere",
      "Kære pædagoger",
      "Kære [KLASSE_1]",
      "Kh. Person 1\n",
      "Kontakt Person 1 i dag",
      "Hilsen Barn A",
      "Person 1 Dansk",
    ]) {
      expect(scrubbed).toContain(expected);
    }

    for (const leaked of [
      "AL",
      "MKS",
      "Sofie",
      "Holm",
      "Møllergaard",
      "Hansen",
    ]) {
      expect(scrubbed).not.toContain(leaked);
    }
  });

  it("includes scrubbed timePlace on reported actions and non-PII thread attachments metadata", () => {
    const state = buildDemoState(TEST_TODAY);
    const { bridge } = createFakeAulaBridge();
    const act = {
      ...makePiiTestAction(),
      timePlace: "kl. 14:00 · Skovvej 12, 2800 Lyngby",
    };
    state.actions = [act, ...state.actions];
    const th0 = state.threads[0];
    if (!th0) throw new Error("Missing demo thread");
    state.threads[0] = {
      ...th0,
      attachments: [
        {
          id: "att-901",
          name: "hemmelig-navneliste.pdf",
          kind: "pdf",
          url: "https://aula.dk/files/hemmelig-navneliste.pdf",
          ocrText: "Fødselsdag hos Sofie",
        },
      ],
    };

    const target = buildActionReportTarget(state, act, { bridge });
    const fields = buildBetaReportSubmissionFields({
      target,
      childrenList: state.children,
      excludePrivateThreads: true,
      includeRawDetails: true,
      anonymize: true,
      expectedChild: null,
      note: null,
      platform: "android",
    });
    const itemData = fields.payload.itemData as { timePlace?: string | null };
    expect(itemData.timePlace).toBe("kl. 14:00 · [adresse], [postnr by]");

    const bundle = buildBenchmarkBundlePayload(state, TEST_TODAY, true, {
      excludePrivateThreads: false,
    }) as {
      itemData: {
        actions: Array<{ id: string; timePlace: string | null }>;
        threads: Array<{
          attachments: Array<Record<string, unknown>>;
        }>;
      };
    };
    const bundledAct = bundle.itemData.actions.find((a) => a.id === act.id);
    expect(bundledAct?.timePlace).toBe("kl. 14:00 · [adresse], [postnr by]");
    expect(bundle.itemData.threads[0]?.attachments).toEqual([
      { id: "[ATT_1]", kind: "pdf" },
    ]);
    expect(JSON.stringify(bundle)).not.toContain("att-901");
    expect(JSON.stringify(bundle)).not.toContain("hemmelig-navneliste.pdf");
  });

  it("uses compact prompt + 2000-char ugeplan cap for .litertlm, caches slow salvaged chunks, and bumps versionCode to 60", async () => {
    expect(APP_VERSION).toBe("0.3.20-beta");
    expect(APP_VERSION_CODE).toBe(60);

    const { bridge } = createFakeAulaBridge();
    const prompts: string[] = [];
    let fakeNow = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => fakeNow);

    const longUgeplan = `${"Almindelig info om ugens fag og lege. ".repeat(65)}\nFredag 27/11: Husk gummistøvler til skovtur.`;
    expect(longUgeplan.length).toBeGreaterThan(2400);

    const cache: Record<string, ReturnType<typeof makePiiTestAction>[]> = {};
    const telemetry = createSyncChunkTelemetry();
    const runUge = (
      runLocalGemmaPrompt: typeof bridge.runLocalGemmaPrompt,
      text: string,
      cache: Record<string, ReturnType<typeof makePiiTestAction>[]>,
      modelKey = "gemma-4-E2B-it.litertlm",
      telemetry = createSyncChunkTelemetry(),
    ) =>
      extractChunkWithCache({
        bridge: { ...bridge, runLocalGemmaPrompt },
        text,
        todayIso: "2026-11-27",
        weekLabel: "2026-W48",
        sourceLabel: "EasyIQ ugeplan",
        child: "Emil",
        source: "prose",
        weekStartIso: "2026-11-23",
        cache,
        useGemma: true,
        modelKey,
        telemetry,
      });

    const slowPrompt: typeof bridge.runLocalGemmaPrompt = async (prompt) => {
      prompts.push(prompt);
      fakeNow += 42_500;
      return {
        available: true,
        modelName: "Gemma 4 E2B (LiteRT-LM) (GPU)",
        output:
          '{"items":[{"date_text":"fredag 27/11","date":"2026-11-27","deadline":null,"type":"husk","title":"Husk gummistøvler fredag","time_place":null,"rsvp_or_pay":null,"quote":"Husk gummistøvler til skovtur."},{"title":"Afbrudt',
      };
    };

    const first = await runUge(
      slowPrompt,
      longUgeplan,
      cache,
      "gemma-4-E2B-it.litertlm",
      telemetry,
    );
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain(
      "Returnér KUN kompakt JSON på ÉN enkelt linje",
    );
    expect((prompts[0]?.split("TEKST:\n")[1] ?? "").length).toBeLessThanOrEqual(
      2000,
    );
    expect(first.llmOutcome).toBe("salvaged_parse_error");
    expect(first.producedBy).toBe("llm+hybrid");
    expect(telemetry.llmAborted).toBe(true);
    expect(telemetry.abortReason).toBe("slow_timeout");
    expect(Object.keys(cache)).toHaveLength(1);

    const second = await runUge(slowPrompt, longUgeplan, cache);
    expect(second.cacheHit).toBe(true);
    expect(prompts).toHaveLength(1);

    // Fast salvaged_parse_error (< 35s) still skips cache; Apple Intelligence keeps full prompt
    const fastCache: Record<string, ReturnType<typeof makePiiTestAction>[]> =
      {};
    fakeNow = 10_000;
    const fastRes = await runUge(
      async (prompt) => {
        prompts.push(prompt);
        fakeNow += 500;
        return {
          available: true,
          modelName: "Gemma 4 E2B (LiteRT-LM) (GPU)",
          output:
            '{"items":[{"date":"2026-11-27","type":"husk","title":"Husk gummistøvler","quote":"Husk gummistøvler."},{"title":"Afbrudt',
        };
      },
      "Husk gummistøvler fredag 27/11.",
      fastCache,
    );
    expect(fastRes.llmOutcome).toBe("salvaged_parse_error");
    expect(Object.keys(fastCache)).toHaveLength(0);

    const iosPrompts: string[] = [];
    await runUge(
      async (prompt) => {
        iosPrompts.push(prompt);
        return {
          available: true,
          modelName: "Apple Intelligence",
          output: '{"items":[]}',
        };
      },
      "Husk regntøj fredag 27/11.",
      {},
      "apple-foundation-models",
    );
    expect(iosPrompts[0]).toContain("STRENGE REGLER:");
  });

  it("maps multi-part teacher/sender name parts to the same Person token and scrubs diagnostics.logLines", () => {
    const base = buildDemoState(TEST_TODAY);
    const th0 = base.threads[0];
    const p0 = base.posts[0];
    const c0 = base.children[0];
    if (!th0 || !p0 || !c0) throw new Error("Missing demo fixtures");

    const liveState = {
      ...base,
      mode: "live" as const,
      children: [{ ...c0, name: "Alma Krogh", firstName: "Alma" }],
      threads: [
        {
          ...th0,
          sender: "Sofie Damgaard Nielsen",
          bodyText:
            "Skriv til Sofie eller Damgaards hold eller Nielsen i klasse 0.A på Fredag i Dansk.",
        },
      ],
      posts: [
        {
          ...p0,
          author: "Sofie Damgaard Nielsen",
          bodyText: "Kontakt Klasselærer Sofie eller Nielsen ved spørgsmål.",
        },
      ],
      attachmentTextCache: {
        "att-1": "Med hilsen fra Damgaards stue og Sofie.",
      },
      diagnostics: {
        ...base.diagnostics,
        logLines: [
          "[Summary] I morgen: Alma: Husk svømning, Emil: Husk madpakke, Freja: Tur",
          "[2026-11-26] Demo-familie indlæst (4 handlinger klar)",
        ],
      },
    };

    const bundle = buildBenchmarkBundlePayload(liveState, TEST_TODAY, true, {
      excludePrivateThreads: false,
    }) as {
      itemData: {
        threads: Array<{ sender: string; bodyText: string }>;
        posts: Array<{ bodyText: string }>;
        attachmentTextCache: Record<string, string>;
        diagnostics: { logLines: string[] };
      };
    };

    expect(bundle.itemData.threads[0]?.sender).toBe("Person 1");
    expect(bundle.itemData.threads[0]?.bodyText).toBe(
      "Skriv til Person 1 eller Person 1s hold eller Person 1 i klasse [KLASSE_1] på Fredag i Dansk.",
    );
    expect(bundle.itemData.posts[0]?.bodyText).toBe(
      "Kontakt Klasselærer Person 1 eller Person 1 ved spørgsmål.",
    );
    expect(bundle.itemData.attachmentTextCache["[ATT_1]"]).toBe(
      "Med hilsen fra Person 1s stue og Person 1.",
    );
    const logJoined = bundle.itemData.diagnostics.logLines.join("\n");
    for (const leaked of ["Alma", "Emil", "Freja"]) {
      expect(logJoined).not.toContain(leaked);
    }
    expect(logJoined).toContain("Barn A: Husk svømning");
  });
});
