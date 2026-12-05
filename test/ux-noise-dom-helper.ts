import type { ExtractedAction } from "skole-parser";
import { type ComponentChild, h, options, render } from "preact";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import { BetaWelcomeModal } from "../src/components/BetaWelcomeModal.tsx";
import { ReadyModelActions } from "../src/components/LocalModelActionsPanel.tsx";
import { NoiseLearningCard } from "../src/components/NoiseLearningCard.tsx";
import { SuppressedNoiseSection } from "../src/components/OverblikSuppressedAndMenus.tsx";
import type { TaskeroAppState } from "../src/types.ts";
import { useBetaFeedbackPrompt } from "../src/useBetaFeedbackPrompt.ts";
import { useNoiseAndFeedback } from "../src/useNoiseAndFeedback.ts";
import {
  mkAct,
  mkBetaAcct,
  mkReadyModelProps,
  noop,
} from "./ux-noise-fixtures.ts";

export class FakeDomNode {
  nodeType: number;
  value = "";
  checked = false;
  disabled = false;
  onclick = null;
  oninput = null;
  onchange = null;
  style: Record<string, string> = {};
  attrs: Record<string, string> = {};
  parentNode: FakeDomNode | null = null;
  childNodes: FakeDomNode[] = [];
  on: Record<string, Array<(e: unknown) => void>> = {};
  constructor(
    public tagName?: string,
    public data?: string,
  ) {
    this.nodeType = tagName === "#text" ? 3 : 1;
  }
  get nextSibling(): FakeDomNode | null {
    const s = this.parentNode?.childNodes;
    return s ? (s[s.indexOf(this) + 1] ?? null) : null;
  }
  setAttribute = (k: string, v: string) => {
    this.attrs[k] = String(v);
  };
  removeAttribute = (k: string) => {
    delete this.attrs[k];
  };
  addEventListener = (t: string, f: (e: unknown) => void) => {
    this.on[t] = [...(this.on[t] ?? []), f];
  };
  removeEventListener = (t: string, f: (e: unknown) => void) => {
    this.on[t] = (this.on[t] ?? []).filter((x) => x !== f);
  };
  insertBefore = (c: FakeDomNode, r?: FakeDomNode | null) => {
    c.parentNode?.removeChild(c);
    c.parentNode = this;
    const i = r ? this.childNodes.indexOf(r) : -1;
    this.childNodes.splice(i >= 0 ? i : this.childNodes.length, 0, c);
    return c;
  };
  removeChild = (c: FakeDomNode) => {
    this.childNodes = this.childNodes.filter((x) => x !== c);
    c.parentNode = null;
    return c;
  };
  dispatch = (t: string) => {
    for (const f of this.on[t] ?? []) {
      f.call(this, {
        type: t,
        target: this,
        currentTarget: this,
        preventDefault: () => undefined,
      });
    }
  };
  txt = (): string =>
    this.nodeType === 3
      ? (this.data ?? "")
      : this.childNodes.map((c) => c.txt()).join("");
  find = (p: (x: FakeDomNode) => boolean): FakeDomNode[] => [
    ...(p(this) ? [this] : []),
    ...this.childNodes.flatMap((c) => c.find(p)),
  ];
}

export async function withFakeDom(
  fn: (
    root: FakeDomNode,
    fireWindow: (type: string, detail?: unknown) => Promise<void>,
    flush: () => Promise<void>,
  ) => Promise<void>,
) {
  const g = globalThis as Record<string, unknown>;
  const prev = { d: g.document, w: g.window, r: options.requestAnimationFrame };
  const winListeners: Record<string, Array<(e: unknown) => void>> = {};
  const docListeners: Record<string, Array<(e: unknown) => void>> = {};
  g.document = {
    visibilityState: "visible",
    createElement: (t: string) => new FakeDomNode(t.toUpperCase()),
    createElementNS: (_: string, t: string) => new FakeDomNode(t.toUpperCase()),
    createTextNode: (d: string) => new FakeDomNode("#text", d),
    addEventListener: (t: string, f: (e: unknown) => void) => {
      docListeners[t] = [...(docListeners[t] ?? []), f];
    },
    removeEventListener: (t: string, f: (e: unknown) => void) => {
      docListeners[t] = (docListeners[t] ?? []).filter((x) => x !== f);
    },
  };
  g.window = {
    addEventListener: (t: string, f: (e: unknown) => void) => {
      winListeners[t] = [...(winListeners[t] ?? []), f];
    },
    removeEventListener: (t: string, f: (e: unknown) => void) => {
      winListeners[t] = (winListeners[t] ?? []).filter((x) => x !== f);
    },
    dispatchEvent: (ev: { type: string; detail?: unknown }) => {
      for (const f of winListeners[ev.type] ?? []) f(ev);
      return true;
    },
  };
  options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
  const flush = () => new Promise<void>((r) => setTimeout(r, 20));
  const fireWindow = async (type: string, detail?: unknown) => {
    for (const f of winListeners[type] ?? []) f({ type, detail });
    await flush();
  };
  const root = new FakeDomNode("DIV");
  try {
    await fn(root, fireWindow, flush);
  } finally {
    render(null, root as unknown as Element);
    await flush();
    g.document = prev.d;
    g.window = prev.w;
    options.requestAnimationFrame =
      prev.r as typeof options.requestAnimationFrame;
  }
}

export async function exerciseNoiseDomFlows(
  bridge: TaskeroBridge,
  state: TaskeroAppState,
  todayIso: string,
) {
  const removedRules: string[] = [];
  let [resetBefore, resetAfter, delBefore, delAfter] = [0, 0, 0, 0];
  let [hasRemoveLabel, delHasSize, openWhileWelcome, openAfterClose] = [
    false,
    false,
    true,
    false,
  ];
  let sharedToBeta: boolean | undefined;

  await withFakeDom(async (root, fireWindow, flush) => {
    const mount = async (v: ComponentChild) => {
      render(v, root as unknown as Element);
      await flush();
    };
    const click = async (label?: string) => {
      root
        .find(
          (n) => n.tagName === "BUTTON" && (!label || n.txt().includes(label)),
        )[0]
        ?.dispatch("click");
      await flush();
    };

    const item = {
      action: mkAct({ id: "c3", title: "Kirke" }),
      reason: "learned_rule" as const,
      ruleLabel: "Kirke",
      ruleId: "rule-1",
    };
    await mount(
      h(SuppressedNoiseSection, {
        suppressed: [item],
        onRestore: noop,
        onRemoveRule: (id) => removedRules.push(id),
      }),
    );
    await click();
    hasRemoveLabel = root.txt().includes("Fjern regel");
    await click("Fjern regel");

    let resets = 0;
    const np = { dismissedIds: ["c1"], flagEvents: [], learnedRules: [] };
    await mount(
      h(NoiseLearningCard, {
        noiseProfile: np,
        onRemoveRule: noop,
        onResetFilter: () => {
          resets += 1;
        },
      }),
    );
    await click("Nulstil støjfilter");
    resetBefore = resets;
    await click("Ja, nulstil støjfilter");
    resetAfter = resets;

    const failBridge: TaskeroBridge = {
      ...bridge,
      isAndroid: () => true,
      aulaHttpRequest: async () => ({ status: 500, body: "{}" }),
    };
    let ctrl: ReturnType<typeof useNoiseAndFeedback> | undefined;
    await mount(
      h(() => {
        ctrl = useNoiseAndFeedback({
          bridge: failBridge,
          state,
          updateState: noop,
          accountToken: "tok-fail",
          todayIso,
          setBannerError: noop,
        });
        return null;
      }, null),
    );
    ctrl?.setAutoShareNoise(true);
    await ctrl?.handleQuickFlagAction(
      state.actions[0] as ExtractedAction,
      "noise",
    );
    await flush();
    sharedToBeta = ctrl?.noiseToast?.sharedToBeta;

    let promptCtrl: ReturnType<typeof useBetaFeedbackPrompt> | undefined;
    let showWelcome = true;
    function PromptHarness() {
      promptCtrl = useBetaFeedbackPrompt({ bridge, enabled: true });
      return h(BetaWelcomeModal, {
        open: showWelcome,
        account: mkBetaAcct(),
        onClose: () => {
          showWelcome = false;
        },
      });
    }
    await mount(h(PromptHarness, null));
    await fireWindow("taskero:native-event", {
      type: "open_beta_feedback_prompt",
    });
    openWhileWelcome = Boolean(promptCtrl?.open);
    showWelcome = false;
    await mount(h(PromptHarness, null));
    openAfterClose = Boolean(promptCtrl?.open);

    let dels = 0;
    await mount(
      h(
        ReadyModelActions,
        mkReadyModelProps(() => {
          dels += 1;
        }),
      ),
    );
    await click("Fjern model");
    delBefore = dels;
    delHasSize = root.txt().includes("2,4 GB");
    await click("Ja, fjern model");
    delAfter = dels;
  });

  return {
    removedRules,
    hasRemoveLabel,
    resetBefore,
    resetAfter,
    sharedToBeta,
    openWhileWelcome,
    openAfterClose,
    delBefore,
    delHasSize,
    delAfter,
  };
}
