import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { parseHydratedState } from "../src/aula/sync-state-persistence.ts";
import {
  isPlayChannelDeviceInfo,
  nativeBridge,
  normalizeDeviceInfo,
} from "../src/bridge/native-bridge.ts";
import { AccountGateScreen } from "../src/components/AccountGateScreen.tsx";
import { BetaJsonPreviewPanel } from "../src/components/BetaJsonPreviewPanel.tsx";
import { BetaReportModal } from "../src/components/BetaReportModal.tsx";
import { OverblikFloatingActions } from "../src/components/OverblikFloatingActions.tsx";
import { TaskeroAccountCard } from "../src/components/TaskeroAccountCard.tsx";
import { copyMobilePayBox } from "../src/controller-action-helpers.ts";
import type { DeviceInfo, TaskeroAccountState } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";
import { withFakeDom } from "./ux-noise-dom-helper.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DOCS_ROOT = resolve(MOBILE_ROOT, "../../docs/taskero");
const noop = () => undefined;
const noopAsync = async () => undefined;

function contrastRatio(fgHex: string, bgHex: string): number {
  const ch = (c: number) =>
    c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4;
  const lum = (hex: string) => {
    const n = Number.parseInt(hex.slice(1), 16);
    return (
      0.2126 * ch((n >> 16) & 255) +
      0.7152 * ch((n >> 8) & 255) +
      0.0722 * ch(n & 255)
    );
  };
  const [a, b] = [lum(fgHex), lum(bgHex)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const readCssVars = (body: string) =>
  Object.fromEntries(
    [...body.matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [
      m[1],
      m[2],
    ]),
  );

const mkAccount = (
  over: Partial<TaskeroAccountState> = {},
): TaskeroAccountState => ({
  token: "tok-1",
  email: "parent@example.invalid",
  plan: "beta_founder",
  planLabel: "Beta Founder",
  expiresAt: "2027-07-31T00:00:00.000Z",
  expiresAtMs: Date.parse("2027-07-31T00:00:00.000Z"),
  quotedProRataDkk: 0,
  active: false,
  checkedAtMs: Date.now(),
  isBetaFounder: true,
  ...over,
});

const gateProps = (over: Record<string, unknown> = {}) => ({
  account: null,
  isEntitled: false,
  isIos: false,
  isPlayChannel: true,
  busy: false,
  error: null,
  onLogin: noopAsync,
  onRefresh: async () => null,
  onLogout: noopAsync,
  onOpenExternalUrl: noop,
  onOpenDemoPreview: noop,
  ...over,
});

const cardProps = (over: Record<string, unknown> = {}) => ({
  account: mkAccount({
    active: true,
    householdRole: "owner",
    canInvitePartner: true,
  }),
  isEntitled: true,
  isIos: false,
  isPlayChannel: true,
  onRefreshAccount: noopAsync,
  onLogoutAccount: noopAsync,
  onOpenAccountGate: noop,
  ...over,
});

describe("Build 53 pre-store iOS PrivacyInfo, Play link guard, contrast, hydration & clipboard", () => {
  it("P0-1: ships valid PrivacyInfo.xcprivacy manifests wired in ios/project.yml", () => {
    const yml = readFileSync(resolve(MOBILE_ROOT, "ios/project.yml"), "utf8");
    const req =
      "NSPrivacyTracking|<false/>|NSPrivacyTrackingDomains|NSPrivacyCollectedDataTypes|NSPrivacyAccessedAPICategoryUserDefaults|CA92.1|1C8F.1|NSPrivacyAccessedAPICategoryDiskSpace|85F4.1|NSPrivacyAccessedAPICategoryFileTimestamp|C617.1".split(
        "|",
      );
    for (const t of ["Taskero", "TaskeroWidget", "TaskeroShareExtension"]) {
      const xml = readFileSync(
        resolve(MOBILE_ROOT, `ios/${t}/PrivacyInfo.xcprivacy`),
        "utf8",
      );
      for (const tok of req) expect(xml).toContain(tok);
      expect(yml).toContain(`- path: ${t}/PrivacyInfo.xcprivacy`);
    }
  });

  it("P0-2: exposes distributionChannel/otaEnabled in getDeviceInfo and suppresses Play links", async () => {
    const base: DeviceInfo = {
      ramGb: 8,
      modelPath: null,
      sdkInt: 35,
      hasCalendarPerm: true,
      hasNotificationPerm: true,
    };
    const play = normalizeDeviceInfo({ ...base, otaEnabled: false }, "android");
    const beta = normalizeDeviceInfo(
      { ...base, distributionChannel: "beta", otaEnabled: true },
      "android",
    );
    expect([
      play.distributionChannel,
      play.otaEnabled,
      isPlayChannelDeviceInfo(play),
    ]).toEqual(["play", false, true]);
    expect([
      beta.distributionChannel,
      beta.otaEnabled,
      isPlayChannelDeviceInfo(beta),
    ]).toEqual(["beta", true, false]);
    expect([
      isPlayChannelDeviceInfo(normalizeDeviceInfo(base, "ios")),
      isPlayChannelDeviceInfo(normalizeDeviceInfo(base, "web")),
    ]).toEqual([false, false]);

    const gateHtml = renderToString(
      h(AccountGateScreen, gateProps({ error: "Fejl" })),
    );
    expect(gateHtml).not.toContain("taskero.dk");
    expect(gateHtml).toContain("i din browser");
    expect(gateHtml).not.toContain("i Safari");
    expect(
      renderToString(h(AccountGateScreen, gateProps({ account: mkAccount() }))),
    ).not.toContain("taskero.dk");
    const cardHtml = renderToString(h(TaskeroAccountCard, cardProps()));
    expect(cardHtml).not.toContain("taskero.dk");
    expect(cardHtml).not.toContain("Invitér partner");

    await withFakeDom(async (root, _fire, flush) => {
      const win = (globalThis as Record<string, unknown>).window as Record<
        string,
        unknown
      >;
      win.TaskeroNative = {
        platform: "android",
        callAsync(callId: string, method: string) {
          const resFn = win.__taskeroResolve as (
            id: string,
            json: string,
          ) => void;
          if (method === "getDeviceInfo")
            resFn(
              callId,
              JSON.stringify({
                ok: true,
                result: {
                  ...base,
                  otaEnabled: false,
                  distributionChannel: "play",
                },
              }),
            );
        },
      };
      const devInfo = await nativeBridge.getDeviceInfo();
      expect([devInfo.distributionChannel, devInfo.otaEnabled]).toEqual([
        "play",
        false,
      ]);

      render(
        h(AccountGateScreen, gateProps({ isPlayChannel: undefined })),
        root as unknown as Element,
      );
      await flush();
      expect(root.txt()).not.toContain("taskero.dk");

      render(
        h(TaskeroAccountCard, cardProps({ isPlayChannel: undefined })),
        root as unknown as Element,
      );
      await flush();
      expect(root.txt()).toContain("webbrowseren");
      expect(root.txt()).not.toContain("Invitér partner");
    });
  });

  it("P1-1 & P1-4: clears iPhone BottomDockNav safe area and passes >= 4.5:1 WCAG AA contrast", () => {
    expect(
      renderToString(
        h(OverblikFloatingActions, {
          compact: false,
          onOpenIntake: noop,
          onOpenMissedReport: noop,
        }),
      ),
    ).toContain("safe-fab-bottom");
    const css = readFileSync(
      resolve(MOBILE_ROOT, "src/styles/app.css"),
      "utf8",
    );
    for (const tok of ".safe-fab-bottom|calc(84px + env(safe-area-inset-bottom, 0px))|html.native-android .safe-fab-bottom|.dark .text-clay|.dark .dark\\:text-clay|#E5926A".split(
      "|",
    )) {
      expect(css).toContain(tok);
    }

    const [r, d] = [
      readCssVars(css.split(".dark {")[0] ?? ""),
      readCssVars((css.split(".dark {")[1] ?? "").split("@theme")[0] ?? ""),
    ];
    const pairs = [
      [r["--pine-ink"], r["--clay"]],
      [d["--pine-ink"], d["--clay"]],
      ...["--card", "--canvas", "--tinted"].flatMap((bg) => [
        [r["--clay"], r[bg]],
        [r["--ink-subtle"], r[bg]],
        [d["--ink-subtle"], d[bg]],
        ["#E5926A", d[bg]],
      ]),
    ];
    for (const [fg, bg] of pairs) {
      expect(contrastRatio(fg ?? "", bg ?? "")).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("P1-7: safely defaults partial/corrupted hydrated state without crashing destructuring", () => {
    for (const bad of ["", "{not-json", "[]", '{"actions":"bad"}']) {
      expect(parseHydratedState(bad)).toBeNull();
    }
    const a1 = {
      id: "a1",
      title: "Frugt",
      quote: "Frugt",
      source: "prose",
      type: "husk",
    };
    const partial = parseHydratedState(
      JSON.stringify({
        mode: "live",
        session: null,
        children: "corrupt",
        presence: null,
        diagnostics: "corrupt",
        actions: [a1, null],
        noiseProfile: { dismissedIds: 42, learnedRules: null },
      }),
    );
    expect(partial?.actions).toHaveLength(1);
    expect([
      partial?.children,
      partial?.presence,
      partial?.manualActions,
      partial?.checkedActionIds,
    ]).toEqual([[], [], [], []]);
    expect(partial?.session).toMatchObject({
      connected: false,
      authMode: "none",
      lastApiVersion: 25,
    });
    expect(partial?.diagnostics).toMatchObject({
      lastSyncAt: null,
      channels: [],
      logLines: [],
    });
    expect(partial?.noiseProfile).toEqual({
      dismissedIds: [],
      flagEvents: [],
      learnedRules: [],
    });
  });

  it("P1-6: surfaces honest clipboard errors without false checkmarks", async () => {
    try {
      const [boxes, errs, okBoxes]: [
        Array<string | null>,
        string[],
        Array<string | null>,
      ] = [[], [], []];
      const deny = vi.fn(async () => {
        throw new Error("Denied");
      });
      const allow = vi.fn(async () => undefined);
      vi.stubGlobal("navigator", { clipboard: { writeText: deny } });
      expect(
        await copyMobilePayBox(
          "1234AB",
          (v) => boxes.push(v),
          (e) => errs.push(e),
        ),
      ).toBe(false);
      expect([boxes, errs[0]?.includes("1234AB")]).toEqual([[null], true]);

      vi.stubGlobal("navigator", { clipboard: { writeText: allow } });
      expect(await copyMobilePayBox("1234AB", (v) => okBoxes.push(v))).toBe(
        true,
      );
      expect(okBoxes).toEqual(["1234AB"]);

      await withFakeDom(async (root, _fire, flush) => {
        const { bridge } = createFakeAulaBridge();
        const runUi = async (
          view: Parameters<typeof render>[0],
          buttons: string[],
        ) => {
          render(view, root as unknown as Element);
          await flush();
          for (const lbl of buttons) {
            root
              .find((n) => n.tagName === "BUTTON" && n.txt().includes(lbl))[0]
              ?.dispatch("click");
            await flush();
          }
        };
        vi.stubGlobal("navigator", { clipboard: { writeText: deny } });
        await runUi(
          h(BetaReportModal, {
            target: {
              itemKind: "action",
              title: "Test",
              assignedChild: "Emil",
              itemData: { id: "x" },
            },
            childrenList: [],
            accountToken: null,
            bridge,
            onClose: noop,
          }),
          ["Kopiér JSON"],
        );
        expect(root.txt()).toContain("Kunne ikke kopiere automatisk");
        expect(root.txt()).not.toContain("Kopieret ✓");

        await runUi(h(BetaJsonPreviewPanel, { previewJson: '{"ok":true}' }), [
          "Se JSON-data",
          "Kopiér JSON",
        ]);
        expect(root.txt()).toContain("Kunne ikke kopiere automatisk");
        expect(root.txt()).not.toContain("Kopieret ✓");

        vi.stubGlobal("navigator", { clipboard: { writeText: allow } });
        await runUi(h(BetaJsonPreviewPanel, { previewJson: '{"ok":true}' }), [
          "Se JSON-data",
          "Kopiér JSON",
        ]);
        expect(root.txt()).toContain("Kopieret ✓");
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("P1-8 & P2-2: syncs store docs to Build 53 / SkoleGateV7 without em-dashes and adds OFL-1.1 font licenses", () => {
    const req =
      "Build 53|SkoleGateV7|PrivacyInfo.xcprivacy|Taskero-konto & Adgang".split(
        "|",
      );
    for (const file of [
      "STORE_DATA_SAFETY_DRAFT.md",
      "APP_STORE_REVIEW_NOTES.md",
    ]) {
      const doc = readFileSync(resolve(DOCS_ROOT, file), "utf8");
      for (const tok of req) expect(doc).toContain(tok);
      for (const bad of ["Build 46", "SkoleGateV2", "—", `/${"config"}/`])
        expect(doc).not.toContain(bad);
    }
    const licenses = readFileSync(
      resolve(MOBILE_ROOT, "THIRD_PARTY_LICENSES.md"),
      "utf8",
    );
    for (const tok of ["@fontsource/dm-sans", "@fontsource/lora", "OFL-1.1"])
      expect(licenses).toContain(tok);
    expect(licenses.split("\n").length).toBeLessThan(200);
  });
});
