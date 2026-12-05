import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  pickFileOcr,
  resolveIncomingShareText,
} from "../src/aula/share-intake.ts";
import { createBlankSlipDraft } from "../src/aula/slip-draft.ts";
import {
  extractFallbackTime,
  splitTimeAndAddress,
} from "../src/aula/slip-draft-helpers.ts";
import { SlipDraftReviewPanel } from "../src/components/SlipDraftReviewPanel.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

describe("V6 slip-draft prose time support", () => {
  it("extracts bare-dot departure/return prose ranges and splits inherited timePlace", () => {
    expect(
      extractFallbackTime("Vi tager afsted 13.15, og er hjemme seneste 15.30."),
    ).toBe("kl. 13:15-15:30");

    expect(splitTimeAndAddress("kl. 13:15-15:30, Skøjtehallen")).toEqual({
      timeText: "kl. 13:15-15:30",
      address: "Skøjtehallen",
    });
  });

  it("reports OCR share errors, pluralizes 1 side vs 2 sider, and warns before discarding edited drafts", async () => {
    const base = createFakeAulaBridge().bridge;
    const errRes = {
      ok: false,
      text: "",
      pages: 0,
      engine: "mlkit" as const,
      error: "OCR fejl",
    };
    const errB = { ...base, extractImageOrPdfText: async () => errRes };
    const emptyB = {
      ...base,
      extractImageOrPdfText: async () => ({
        ok: true,
        text: " ",
        pages: 1,
        engine: "mlkit" as const,
      }),
    };
    expect(
      await resolveIncomingShareText(errB, { uri: "file:///a.jpg" }),
    ).toEqual({ text: "", error: "OCR fejl" });
    expect(
      (await resolveIncomingShareText(emptyB, { uri: "file:///b.jpg" }))?.error,
    ).toContain("Ingen læsbar tekst");

    const g = globalThis as Record<string, unknown>;
    const prevFR = g.FileReader;
    g.FileReader = class {
      result = "data:application/pdf;base64,QQ==";
      onload: (() => void) | null = null;
      readAsDataURL() {
        queueMicrotask(() => this.onload?.());
      }
    };
    try {
      const f = new File(["A"], "1.pdf", { type: "application/pdf" });
      const b2 = {
        ...base,
        extractImageOrPdfText: async () => ({
          ok: true,
          text: "S1",
          pages: 2,
          engine: "pdfkit",
        }),
      };
      const r1 = await pickFileOcr(base, f);
      const r2 = await pickFileOcr(b2, f);
      expect(r1.ok && r1.statusMsg).toContain("1 side)");
      expect(r2.ok && r2.statusMsg).toContain("2 sider)");
    } finally {
      g.FileReader = prevFR;
    }

    const demoKids = buildDemoState("2026-12-04").children.slice(0, 1);
    const noop = () => undefined;
    const warnHtml = renderToString(
      h(SlipDraftReviewPanel, {
        drafts: [
          {
            ...createBlankSlipDraft({
              child: "Freja",
              text: "Test",
              source: "photo",
            }),
            title: "Rettet",
          },
        ],
        ocrText: "Test",
        engineLabel: "regex",
        fallbackBlankUsed: false,
        hasEditedDrafts: true,
        childrenList: demoKids,
        saving: false,
        onChangeDraft: noop,
        onRemoveDraft: noop,
        onAddDraft: noop,
        onBackToSource: noop,
        onConfirm: noop,
      }),
    );
    expect(warnHtml).toContain("Gennemgå udtrukne felter");
  });
});
