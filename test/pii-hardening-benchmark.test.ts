import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { buildBenchmarkBundlePayload } from "../src/auth/benchmark-bundle.ts";
import { scrubReportDataValue } from "../src/auth/beta-report-scrub.ts";
import { scrubDanishAddressesAndPostalCodes } from "../src/auth/bundle-address-scrub.ts";
import { createAnonContext, scrubText } from "../src/auth/bundle-anonymizer.ts";
import { isPrivateSnapshotThread } from "../src/auth/bundle-privacy.ts";
import type { AulaThreadItem, TaskeroAppState } from "../src/types.ts";

const TODAY = "2026-12-10";

function makeThread(
  overrides: Partial<AulaThreadItem> &
    Pick<AulaThreadItem, "threadId" | "subject" | "sender" | "bodyText">,
): AulaThreadItem {
  return {
    latestMessageId: `${overrides.threadId}-m1`,
    publishedAt: "2026-12-09T10:00:00Z",
    isSensitive403: false,
    unreadInAula: false,
    actionable: false,
    takeaway: "",
    isMenu: false,
    attachments: [],
    contentHash: `h-${overrides.threadId}`,
    ...overrides,
  };
}

function makeSyntheticState(): TaskeroAppState {
  const base = buildDemoState(TODAY);
  return {
    ...base,
    children: [
      {
        id: "c-lukas",
        userId: "u-lukas",
        profileId: "p-lukas",
        name: "Lukas Møller-Hansen",
        firstName: "Lukas",
        institutionName: "Bakkegårdsskolen",
        institutionCode: "751001",
        className: "2.B",
        classGroupId: "grp-2b",
        groupNames: ["Solstrålen"],
      },
    ],
    posts: [],
    threads: [
      makeThread({
        threadId: "th-private",
        subject: "Individuel aftale",
        publishedAt: "2026-12-09T10:00:00Z",
        sender: "Bo",
        childName: "Lukas",
        bodyText: "Ring vedr. samtale.",
        attachments: [
          {
            id: "att-priv-ocr",
            name: "fortroligt.pdf",
            kind: "pdf",
            url: "https://example.invalid/priv.pdf",
          },
        ],
        debugMeta: {
          matchedChild: "Lukas",
          matchReason: "id-match",
          institutionCode: "751001",
          rawKeys: ["id", "subject"],
          regardingChildrenRaw: [],
          recipientsRaw: [{ name: "Camilla Møller" }],
          sharedWithGroupsRaw: [],
        },
      }),
      makeThread({
        threadId: "th-public",
        subject: "Ugebrev 2.B",
        publishedAt: "2026-12-09T11:00:00Z",
        sender: "Per Nielsen",
        childName: "Lukas",
        bodyText: "Husk tur fredag.",
        attachments: [
          {
            id: "att-pub-ocr",
            name: "ugebrev.pdf",
            kind: "pdf",
            url: "https://example.invalid/pub.pdf",
          },
        ],
        debugMeta: {
          matchedChild: "Lukas",
          matchReason: "group-match",
          institutionCode: "751001",
          rawKeys: ["id", "subject"],
          regardingChildrenRaw: [],
          recipientsRaw: Array.from({ length: 12 }, (_, i) => ({
            name: `F${i}`,
          })),
          sharedWithGroupsRaw: [{ name: "Solstrålen" }],
        },
      }),
    ],
    ugeplaner: [],
    lessons: [],
    lunchMenus: [],
    meetings: [],
    birthdays: [],
    actions: [],
    actionSourceMap: {
      "act-priv-att": "th:th-private#att:att-priv-map",
    },
    attachmentTextCache: {
      "att-priv-ocr": "HEMMLIG_PDF_FRA_PRIVAT_TRAAD",
      "att-priv-map": "HEMMELIG_PDF_FRA_SOURCEMAP",
      "att-pub-ocr": "Offentlig ugeplan OCR tekst",
    },
  };
}

describe("PII scrubber hardening (10-bug benchmark regressions)", () => {
  it("scrubs short adult roster names (Bo/Per/Eva/Liv/Ali) while guarding Danish phrases like Per 1. januar", () => {
    const state = makeSyntheticState();
    state.threads.push(
      makeThread({
        threadId: "th-short-1",
        subject: "Ugebrev",
        publishedAt: "2026-12-09T12:00:00Z",
        sender: "Eva",
        bodyText: "Hej fra Liv og Ali.",
      }),
      makeThread({
        threadId: "th-short-2",
        subject: "Ugebrev",
        publishedAt: "2026-12-09T12:05:00Z",
        sender: "Liv",
        bodyText: "Ali kommer i morgen.",
      }),
      makeThread({
        threadId: "th-short-3",
        subject: "Ugebrev",
        publishedAt: "2026-12-09T12:10:00Z",
        sender: "Ali",
        bodyText: "Vi ses.",
      }),
    );
    const ctx = createAnonContext(state, true);
    const text =
      "Bo og Per møder Eva, Liv og Ali. Per 1. januar gælder nye tider per dag og per mail. Vi ønsker alle et godt liv.";
    const scrubbed = scrubText(ctx, text);
    for (const leaked of ["Bo", "Eva", "Liv", "Ali"]) {
      expect(scrubbed).not.toMatch(new RegExp(`\\b${leaked}\\b`));
    }
    expect(scrubbed).toContain("Per 1. januar");
    expect(scrubbed).toContain("per dag");
    expect(scrubbed).toContain("per mail");
    expect(scrubbed).toContain("et godt liv");
    expect(scrubbed).toMatch(/og Person \d+ møder/);
  });

  it("applies allowPossessive for school and group names and matches Unicode Danish emails", () => {
    const ctx = createAnonContext(makeSyntheticState(), true);
    const out = scrubText(
      ctx,
      "Velkommen til Bakkegårdsskolens fest i Solstrålens have. Skriv til søren.ø@skole.example eller rené.æøå@eksempel.dk.",
    );
    expect(out).not.toContain("Bakkegårdsskolen");
    expect(out).not.toContain("Solstrålen");
    expect(out).toContain("[INSTITUTION_1]s");
    expect(out).toContain("[GRUPPE_1]s");
    expect(out).not.toContain("søren");
    expect(out).not.toContain("rené");
    expect(out).toContain("[email]");
  });

  it("preserves year ranges and dates while scrubbing real phones, spaced/en-dash/em-dash CPR, and extended street suffixes", () => {
    const ctx = createAnonContext(makeSyntheticState(), true);
    const dates = scrubText(
      ctx,
      "Skoleåret 2025-2026 starter 2026-03-18. Dato: 14-02-1980, 14.02.1980 og 20260318.",
    );
    expect(dates).toContain("2025-2026");
    expect(dates).toContain("2026-03-18");
    expect(dates).toContain("14-02-1980");
    expect(dates).toContain("14.02.1980");
    expect(dates).toContain("20260318");
    expect(dates).not.toContain("[tlf]");

    const phones = scrubText(
      ctx,
      "MobilePay 20 15 20 40 eller 20152040, fastnet 20.14.55.88.",
    );
    expect(phones).not.toMatch(/20\s*15\s*20\s*40|20\.14\.55\.88/);
    expect(phones).toContain("[tlf]");

    const cprs = scrubDanishAddressesAndPostalCodes(
      "CPR: 140280 0000, 140280–0000, 140280—0000, 140280-0000 og ugyldig 991580 0000.",
    );
    expect(cprs).not.toMatch(/140280/);
    expect(cprs.match(/\[cpr\]/g)).toHaveLength(4);
    expect(cprs).toContain("991580 0000");

    for (const addr of [
      "Islands Brygge 12",
      "Havnebryggen 4",
      "Birkelunden 8",
      "Kildeengen 3",
      "Bredstræde 15",
      "Mosekær 7",
      "Kornager 9",
      "Slotsholmen 2",
    ]) {
      expect(scrubDanishAddressesAndPostalCodes(`Mødested: ${addr}`)).toBe(
        "Mødested: [adresse]",
      );
    }
  });

  it("scrubs parenthetical relation names and [KLASSE_1] multi-token signatures", () => {
    const ctx = createAnonContext(makeSyntheticState(), true);
    const parentSig = scrubText(
      ctx,
      "Jeg henter kl. 15.\nMvh. Mette (Emils mor)",
    );
    expect(parentSig).not.toMatch(/Mette|Emils|Emil/);
    expect(parentSig).toMatch(/\(Person \d+s mor\)/);

    const tilSig = scrubText(ctx, "Tak for i dag.\nKh. Anders (far til Ida)");
    expect(tilSig).not.toMatch(/Anders|Ida/);
    expect(tilSig).toMatch(/\(far til Person \d+\)/);

    const teamSig = scrubText(
      ctx,
      "God weekend!\nBedste hilsner Lærerteamet 2.B / Tina & Bo",
    );
    expect(teamSig).toContain("[KLASSE_1]");
    expect(teamSig).not.toMatch(/Tina|\bBo\b/);
  });

  it("filters attachmentTextCache OCR for omittedThreadIds in benchmark bundles", () => {
    const payload = buildBenchmarkBundlePayload(
      makeSyntheticState(),
      TODAY,
      true,
      { excludePrivateThreads: true },
    );
    const json = JSON.stringify(payload);
    expect(json).not.toContain("HEMMLIG_PDF_FRA_PRIVAT_TRAAD");
    expect(json).not.toContain("HEMMELIG_PDF_FRA_SOURCEMAP");
    expect(json).toContain("Offentlig ugeplan OCR tekst");
  });

  it("catches Art. 9 health/PPR broadcasts even when recipientCount > 5 and masks numeric IDs in scrubReportDataValue", () => {
    const broadcastBase = {
      debugMeta: {
        recipientCount: 24,
        sharedWithGroupsRaw: [{ name: "2.B" }],
      },
    };
    for (const bodyText of [
      "Husk barnets EpiPen og allergi ved tur.",
      "Barn med diabetes skal have medicin kl. 12.",
      "Opfølgning med PPR efter diagnose.",
    ]) {
      expect(
        isPrivateSnapshotThread({
          ...broadcastBase,
          subject: "Ugebrev 2.B",
          bodyText,
        }),
      ).toBe(true);
    }
    expect(
      isPrivateSnapshotThread({
        ...broadcastBase,
        subject: "Ugebrev 2.B",
        bodyText: "Husk madpakke og regntøj til skovtur fredag.",
      }),
    ).toBe(false);

    const ctx = createAnonContext(makeSyntheticState(), true);
    const scrubbed = scrubReportDataValue(
      {
        profileId: 123456,
        institutionCode: 751001,
        threadId: 998877,
        childId: 445566,
        userId: 334455,
        postId: 112233,
        groupId: 556677,
        recipientCount: 24,
        matchCount: 3,
      },
      ctx,
    ) as Record<string, unknown>;
    expect(scrubbed.profileId).toBe("[PROF_1]");
    expect(scrubbed.institutionCode).toBe("[INST_KODE_1]");
    expect(scrubbed.threadId).toBe("[TH_1]");
    expect(scrubbed.childId).toBe("[CHILD_1]");
    expect(scrubbed.userId).toBe("[USR_1]");
    expect(scrubbed.postId).toBe("[POST_1]");
    expect(scrubbed.groupId).toBe("[GRP_1]");
    expect(scrubbed.recipientCount).toBe(24);
    expect(scrubbed.matchCount).toBe(3);
  });
});
