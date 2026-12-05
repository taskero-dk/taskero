import { options, render } from "preact";
import { normalizePresence } from "../src/aula/aula-presence-bday-parser.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import type { AulaChild } from "../src/types.ts";

export const TODAY = "2026-12-03";
export const YDAY = "2026-12-02";
export const DEMO = buildDemoState(TODAY);
export const noop = () => undefined;

export const DAYCARE_NEUTRAL: AulaChild = {
  id: "c-regn",
  userId: "u-regn",
  profileId: "p-regn",
  name: "Lille Lærke",
  firstName: "Lærke",
  institutionName: "Regnbuen",
  institutionCode: "REG1",
  className: "Brumbasserne",
  classGroupId: "grp-brum",
};

export const SCHOOL_SIBLING: AulaChild = {
  id: "c-storm",
  userId: "u-storm",
  profileId: "p-storm",
  name: "Store Storm",
  firstName: "Storm",
  institutionName: "Bakkebyskolen",
  institutionCode: "SKO1",
  className: "0.A",
  classGroupId: "grp-0a",
};

type Fn = (e: unknown) => void;

export class MiniNode {
  nodeType = 1;
  value = "";
  onclick = null;
  oninput = null;
  parentNode?: MiniNode;
  childNodes: MiniNode[] = [];
  attrs: Record<string, string> = {};
  on: Record<string, Fn[]> = {};
  constructor(
    public tagName = "",
    public data?: string,
  ) {
    if (data !== undefined) this.nodeType = 3;
  }
  get nextSibling(): MiniNode | null {
    const s = this.parentNode?.childNodes;
    return s?.[s.indexOf(this) + 1] ?? null;
  }
  setAttribute = (k: string, v: string) => {
    this.attrs[k] = v;
  };
  removeAttribute = (k: string) => {
    delete this.attrs[k];
  };
  removeEventListener = noop;
  addEventListener = (t: string, f: Fn) => {
    this.on[t] = [...(this.on[t] ?? []), f];
  };
  removeChild = (c: MiniNode) => {
    this.childNodes = this.childNodes.filter((x) => x !== c);
    return c;
  };
  insertBefore = (c: MiniNode, r?: MiniNode | null) => {
    c.parentNode?.removeChild(c);
    c.parentNode = this;
    this.childNodes.splice(r ? this.childNodes.indexOf(r) : 1e9, 0, c);
    return c;
  };
}

export const nodeText = (n: MiniNode): string =>
  n.data ?? n.childNodes.map(nodeText).join("");

export const findTags = (n: MiniNode, tag: string): MiniNode[] => [
  ...(n.tagName === tag ? [n] : []),
  ...n.childNodes.flatMap((c) => findTags(c, tag)),
];

export const tapButton = async (root: MiniNode, label: string) => {
  const btn = findTags(root, "BUTTON").find((b) => nodeText(b).includes(label));
  btn?.on.click?.[0]?.call(btn, { type: "click", target: btn });
  await new Promise((r) => setTimeout(r, 20));
  return btn;
};

export async function withDom(run: (root: MiniNode) => Promise<void>) {
  const g = globalThis as Record<string, unknown>;
  const [prevDoc, prevRaf] = [g.document, options.requestAnimationFrame];
  g.document = {
    createElement: (t: string) => new MiniNode(t.toUpperCase()),
    createElementNS: (_: string, t: string) => new MiniNode(t.toUpperCase()),
    createTextNode: (d: string) => new MiniNode(undefined, d),
  };
  options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
  const root = new MiniNode("DIV");
  try {
    await run(root);
  } finally {
    render(null, root as unknown as Element);
    g.document = prevDoc;
    options.requestAnimationFrame = prevRaf;
  }
}

export function buildChannelTestFixtures() {
  const dcPresence = normalizePresence(
    { status: 3, location: "Brumbasserne", checkInTime: "08:00:00" },
    DAYCARE_NEUTRAL,
  );
  const stormPlan = {
    ...(DEMO.ugeplaner[0] as (typeof DEMO.ugeplaner)[number]),
    childId: SCHOOL_SIBLING.id,
    childName: "Storm",
  };
  const stormLesson = {
    child: "Storm",
    date: TODAY,
    subject: "Dansk",
    note: "08:15-09:45",
  };
  return {
    dcPresence,
    stormPlan,
    stormLesson,
    channelProps: {
      ...DEMO,
      todayIso: TODAY,
      childrenList: [DAYCARE_NEUTRAL, SCHOOL_SIBLING],
      presence: [dcPresence],
      ugeplaner: [stormPlan],
      lessons: [stormLesson],
      meetings: [
        {
          id: "m-dc",
          title: "Stuesamtale",
          childId: DAYCARE_NEUTRAL.id,
          childName: "Lærke",
          booked: false,
          startIso: "2026-12-08T14:00:00+01:00",
          endIso: "2026-12-08T14:20:00+01:00",
          location: "Regnbuen",
          teacher: "Maja",
        },
      ],
      birthdays: [
        {
          profileId: "b-dc",
          name: "Clara V",
          childName: "Lærke",
          nextDateIso: "2026-12-05",
          daysUntil: 2,
          turningAge: 2,
        },
      ],
      seenKeys: [],
      onMarkSeen: noop,
      onScanAttachment: async () => {},
      onOpenUrl: noop,
    },
  };
}

export function buildSeenSearchFixtures() {
  const th0 = {
    ...(DEMO.threads[0] as (typeof DEMO.threads)[number]),
    threadId: "th-seen",
    subject: "Fælles info om julefest",
    childName: undefined,
    actionable: true,
    publishedAt: "2026-11-30T10:00:00Z",
    bodyText: "Husk nissehue og blåbærgrød til julefest.",
  };
  const post0 = {
    ...(DEMO.posts[0] as (typeof DEMO.posts)[number]),
    postId: "p-seen",
    title: "Tur i skoven",
    childName: "Lærke",
    actionable: false,
    publishedAt: "2026-12-01T08:15:00Z",
    bodyText: "Vi tager regntøj med.",
  };
  return { th0, post0 };
}
