import type { ExtractedAction } from "skole-parser";
import { buildMissedActionSubmission } from "../src/aula/missed-action-helper.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { TaskeroAppState } from "../src/types.ts";
import type { AppUpdateController } from "../src/useAppUpdate.ts";

export const noop = () => undefined;
export const asyncNoop = async () => undefined;

export const mkAct = (o: Partial<ExtractedAction>): ExtractedAction => ({
  id: o.id ?? "a1",
  child: "Emil",
  source: "calendar",
  date: "2026-12-09",
  deadline: null,
  type: "husk",
  title: "Eksempel",
  timePlace: null,
  rsvpPhone: null,
  mobilePayBox: null,
  amountDkk: null,
  url: null,
  quote: "Eksempel",
  prepLeadDays: 1,
  smsRsvpHref: null,
  ...o,
});

export const mkBetaAcct = () => ({
  token: "tok",
  email: "b@eksempel.dk",
  plan: "beta_founder",
  planLabel: "Beta",
  expiresAt: "2027-07-01T00:00:00Z",
  expiresAtMs: Date.now() + 99_999_999,
  quotedProRataDkk: 0,
  active: true,
  checkedAtMs: Date.now(),
  isBetaFounder: true,
});

export function mkPrivacyTabProps(
  bridge: TaskeroBridge,
  demo: TaskeroAppState,
) {
  return {
    bridge,
    account: null,
    isEntitled: false,
    mode: "demo" as const,
    session: demo.session,
    needsReauth: false,
    childrenCount: 2,
    syncing: false,
    diagnostics: demo.diagnostics,
    onRefreshAccount: asyncNoop,
    onLogoutAccount: asyncNoop,
    onOpenAccountGate: noop,
    onLoginMitId: asyncNoop,
    onSyncNow: noop,
    onLogout: asyncNoop,
    onSwitchToDemo: noop,
    onWipeLocalData: asyncNoop,
    onRemoveNoiseRule: noop,
    onResetNoiseFilter: noop,
  };
}

export function mkReadyModelProps(onDeleteModel: () => void) {
  return {
    installedLabel: "Gemma 4",
    selectedModel: {
      id: "g4",
      name: "Gemma 4",
      fileName: "gemma.litertlm",
      format: "litertlm" as const,
      repoId: "r",
      downloadUrl: "https://example.com",
      modelCardUrl: "https://example.com",
      sizeBytes: 2_500_000_000,
      sizeLabel: "2,4 GB",
      license: "Apache 2.0",
      minRamGb: 6,
      disableThinking: true,
    },
    isSelectedInstalled: true,
    busy: false,
    testing: false,
    testResult: null,
    onStartDownload: noop,
    onPickModel: noop,
    onDeleteModel,
    onTestModel: noop,
  };
}

export function mkUpdateController(): AppUpdateController {
  return {
    isAndroid: true,
    isIos: false,
    modalOpen: true,
    busy: false,
    bannerDismissed: false,
    status: {
      state: "available",
      currentVersionCode: 50,
      currentVersionName: "0.3.14-beta",
      availableVersionCode: 51,
      availableVersionName: "0.3.15-beta",
      sizeBytes: 49_000_000,
      bytesDownloaded: 0,
      percent: 0,
      uploadedAt: null,
      canInstallPackages: true,
      hasDownloadedApk: false,
      error: null,
    },
    checkNow: asyncNoop,
    downloadAndInstall: asyncNoop,
    installDownloaded: asyncNoop,
    dismissBanner: noop,
    dismissModal: noop,
  };
}

export function mkMissedSub(
  state: TaskeroAppState,
  sendToBeta: boolean,
  title: string,
) {
  return buildMissedActionSubmission({
    state,
    title,
    child: "Emil",
    dateIso: "2026-12-03",
    itemType: "husk",
    channel: "ugeplan",
    sourceKey: "",
    extraNote: "",
    anonymize: true,
    addToChecklist: true,
    sendToBeta,
  });
}
