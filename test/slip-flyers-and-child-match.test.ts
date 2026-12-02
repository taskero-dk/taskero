import { describe, expect, it } from "vitest";
import { extractSlipDrafts } from "../src/aula/slip-draft.ts";
import { inferSlipChild } from "../src/aula/slip-draft-helpers.ts";
import { scrubInlineSignatures } from "../src/auth/bundle-signature-scrub.ts";
import type { AulaChild } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-29";

const CHILDREN: AulaChild[] = [
  {
    id: "c1",
    userId: "u1",
    profileId: "p1",
    name: "Oskar Test",
    firstName: "Oskar",
    institutionName: "Skovbakkeskolen",
    institutionCode: "1001",
    className: "0.D",
    classGroupId: "g1",
  },
  {
    id: "c2",
    userId: "u1",
    profileId: "p2",
    name: "Alma Test",
    firstName: "Alma",
    institutionName: "Skovbakkeskolen",
    institutionCode: "1001",
    className: "2.A",
    classGroupId: "g2",
  },
  {
    id: "c3",
    userId: "u1",
    profileId: "p3",
    name: "Freja Test",
    firstName: "Freja",
    institutionName: "Skovbakkeskolen",
    institutionCode: "1001",
    className: "5.B",
    classGroupId: "g3",
  },
];

describe("Build 32 slip-draft flyers, child/class attribution & RSVP PII scrubbing", () => {
  it("auto-matches C1 (OSKRR -> Oskar), C2 (2. årgang -> Alma, past 27/11), and C3 (2.a -> Alma)", async () => {
    const { bridge } = createFakeAulaBridge();

    const c1Text = [
      "invitation til min 6 ars fodselsdag",
      "Du inviteres hermed til ?6 rs fødselsdag",
      "Kære OSKRR",
      "d. 19. december kl. 10-12",
      "Skovvej 12",
      "SU. på 12345678 senest d. 10. december.",
      "Mange hilsner",
      "Mikkel",
    ].join("\n");
    const c1 = await extractSlipDrafts({
      bridge,
      text: c1Text,
      children: CHILDREN,
      todayIso: TODAY,
      useGemma: false,
      source: "photo",
    });
    expect(c1.drafts).toHaveLength(1);
    expect(c1.drafts[0]?.child).toBe("Oskar");
    expect(c1.drafts[0]?.title).toBe("6 års fødselsdag – Mikkel");
    expect(c1.drafts[0]?.date).toBe("2026-12-19");
    expect(c1.drafts[0]?.address).toBe("Skovvej 12");

    const c2Text = [
      "2. ÅRGANG INVITERER BEDSTEFORÆLDRE TII",
      "1ULEKLIP",
      "0G HYGGE",
      "FREDAG DEN 27/11",
      "KL. 10.00 - 11.45",
      "I KLASSEN",
    ].join("\n");
    const c2 = await extractSlipDrafts({
      bridge,
      text: c2Text,
      children: CHILDREN,
      todayIso: TODAY,
      useGemma: false,
      source: "photo",
    });
    expect(c2.drafts).toHaveLength(1);
    expect(c2.drafts[0]?.child).toBe("Alma");
    expect(c2.drafts[0]?.date).toBe("2026-11-27");
    expect(c2.drafts[0]?.timeText).toBe("KL. 10.00-11.45");
    expect(c2.drafts[0]?.address).toBe("I klassen");

    const c3Text = [
      "Trivselsgruppe 2",
      "inviterer til",
      "JULEHYGGE",
      "for 2.a",
      "Vi skal julehygge med risengrød og",
      "julekalender. Vi sørger for grød og saft.",
      "Alle bedes medbringe deres egen skål",
      "0g ske - vi har krus til saft til alle.",
      "ONSDAG | 9/12 | 17.15-19.00",
      "SU. senest fredag 4/12 til",
      "Maja på 22334455.",
      "Mødested:",
      "Bevægelsesrummet",
    ].join("\n");
    const c3 = await extractSlipDrafts({
      bridge,
      text: c3Text,
      children: CHILDREN,
      todayIso: TODAY,
      useGemma: false,
      source: "photo",
    });
    expect(c3.drafts).toHaveLength(1);
    expect(c3.drafts[0]?.child).toBe("Alma");
    expect(c3.drafts[0]?.title).toBe(
      "Julehygge for 2.a – medbring egen skål og ske",
    );
    expect(c3.drafts[0]?.date).toBe("2026-12-09");
    expect(c3.drafts[0]?.deadline).toBe("2026-12-04");
    expect(c3.drafts[0]?.timeText).toBe("17.15-19.00");
    expect(c3.drafts[0]?.address).toBe("Bevægelsesrummet");
    expect(c3.drafts[0]?.rsvpPhone).toBe("22334455");
  });

  it("handles multi-event 2-date slips without cross-leaking time/address and enforces unique child matching", async () => {
    const { bridge } = createFakeAulaBridge();
    const multiText = [
      "December i 2.A og 5.B:",
      "Fredag 4/12: Juleklip i 2.A kl. 10.00-12.00",
      "Onsdag 16/12: Luciaoptog i 5.B kl. 08.15 i Aulaen",
    ].join("\n");

    const res = await extractSlipDrafts({
      bridge,
      text: multiText,
      children: CHILDREN,
      todayIso: TODAY,
      useGemma: false,
      source: "photo",
    });
    expect(res.drafts).toHaveLength(2);
    expect(res.drafts[0]?.date).toBe("2026-12-04");
    expect(res.drafts[0]?.address).not.toContain("Aulaen");
    expect(res.drafts[0]?.child).toBe("Alma");
    expect(res.drafts[1]?.date).toBe("2026-12-16");
    expect(res.drafts[1]?.address).toBe("I aulaen");
    expect(res.drafts[1]?.child).toBe("Freja");

    // Avoid false positive on "kl. 10 aften" or ambiguous same-grade siblings
    expect(
      inferSlipChild("Møde kl. 10 aften i hallen", CHILDREN),
    ).toBeUndefined();
    const twins: AulaChild[] = [
      ...CHILDREN,
      {
        id: "c4",
        userId: "u1",
        profileId: "p4",
        name: "Liva Test",
        firstName: "Liva",
        institutionName: "Skovbakkeskolen",
        institutionCode: "1001",
        className: "2.B",
        classGroupId: "g4",
      },
    ];
    expect(
      inferSlipChild("2. årgang inviterer til juleklip", twins),
    ).toBeUndefined();
    expect(inferSlipChild("Kære alva", CHILDREN)).toBeUndefined();
  });

  it("scrubs RSVP contact names before phone numbers and [tlf] without touching generic nouns", () => {
    expect(
      scrubInlineSignatures(
        "SU. senest fredag 4/12 til Maja på [tlf]",
        () => "Person 1",
      ),
    ).toBe("SU. senest fredag 4/12 til [Person] på [tlf]");

    expect(
      scrubInlineSignatures(
        "SU. senest fredag 4/12 til\nMaja Hansen på 22334455.\nSkriv til kontoret på [tlf]",
        () => "Person 1",
      ),
    ).toBe(
      "SU. senest fredag 4/12 til\n[Person] på 22334455.\nSkriv til kontoret på [tlf]",
    );

    expect(
      scrubInlineSignatures(
        "Kontakt Barn A på [tlf] eller sms til Freja på +45 20 11 22 33",
        () => "Person 1",
      ),
    ).toBe("Kontakt Barn A på [tlf] eller sms til [Person] på +45 20 11 22 33");
  });

  it("preserves photo OCR line breaks when local LLM flattens OCR header and drops deadline-only LLM time_place", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const c3Text = [
      "Trivselsgruppe 2",
      "inviterer til",
      "JULEHYGGE",
      "for 2.a",
      "Alle bedes medbringe deres egen skål",
      "0g ske - vi har krus til saft til alle.",
      "ONSDAG | 9/12 | 17.15-19.00",
      "SU. senest fredag 4/12 til",
      "Maja på 22334455.",
      "Mødested:",
      "Bevægelsesrummet",
    ].join("\n");

    const flattenedOcrBridge = {
      ...base,
      runLocalGemmaPrompt: async () => ({
        available: true,
        modelName: "DFM Mimir v1.8",
        output: [
          "OCR: Trivselsgruppe 2 inviterer til JULEHYGGE for 2.a ONSDAG 9/12 17.15-19.00 Mødested: Bevægelsesrummet",
          "```json",
          JSON.stringify({
            items: [
              {
                type: "husk",
                title: "Julehygge",
                date: "2026-12-09",
                deadline: "2026-12-04",
                time_place: "17.15-19.00, i Bevægelsesrummet",
                rsvp_or_pay: "22334455",
                quote: "JULEHYGGE for 2.a",
              },
            ],
          }),
          "```",
        ].join("\n"),
      }),
    };

    const c3Llm = await extractSlipDrafts({
      bridge: flattenedOcrBridge,
      text: c3Text,
      children: CHILDREN,
      todayIso: TODAY,
      useGemma: true,
      source: "photo",
    });
    expect(c3Llm.drafts).toHaveLength(1);
    expect(c3Llm.normalizedOcrText).toContain("\n");
    expect(c3Llm.drafts[0]?.title).toBe(
      "Julehygge for 2.a – medbring egen skål og ske",
    );
    expect(c3Llm.drafts[0]?.address).toBe("Bevægelsesrummet");
    expect(c3Llm.drafts[0]?.timeText).toBe("17.15-19.00");

    const klassekasseBridge = {
      ...base,
      runLocalGemmaPrompt: async () => ({
        available: true,
        modelName: "DFM Mimir v1.8",
        output: JSON.stringify({
          items: [
            {
              type: "betaling",
              title: "Klassekasse 5.B",
              date: null,
              deadline: "2026-12-10",
              time_place: "Indbetaling senest torsdag d. 10/12",
              rsvp_or_pay: "75 kr. på MobilePay 88991",
              quote: "Indbetaling senest torsdag d. 10/12 på MobilePay 88991",
            },
          ],
        }),
      }),
    };
    const c9Llm = await extractSlipDrafts({
      bridge: klassekasseBridge,
      text: "Klassekasse 5.B\nIndbetal 75 kr. på MobilePay 88991 senest torsdag d. 10/12",
      children: CHILDREN,
      todayIso: TODAY,
      useGemma: true,
      source: "photo",
    });
    expect(c9Llm.drafts).toHaveLength(1);
    expect(c9Llm.drafts[0]?.child).toBe("Freja");
    expect(c9Llm.drafts[0]?.address).toBe("");
    expect(c9Llm.drafts[0]?.timeText).toBe("");
    expect(c9Llm.drafts[0]?.mobilePayBox).toBe("88991");
  });
});
