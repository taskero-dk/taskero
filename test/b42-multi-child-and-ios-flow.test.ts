import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h, options, render } from "preact";
import { renderToString as rts } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { expandDualDateMilestones } from "../src/aula/action-milestones.ts";
import { fetchBirthdaysForChildren as fetchBdays } from "../src/aula/aula-calendar-api.ts";
import { normalizePresence } from "../src/aula/aula-presence-bday-parser.ts";
import { buildCalendarSlimEvents as buildCal } from "../src/aula/calendar-events-model.ts";
import { resolveCircadianPhase } from "../src/aula/circadian-rhythm.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { mergeSfoPresenceSnapshot as mergeSfo } from "../src/aula/sfo-timeline.ts";
import { resolveActionSource as resolveSrc } from "../src/aula/source-message-lookup.ts";
import * as fbApi from "../src/auth/beta-feedback-api.ts";
import * as nb from "../src/bridge/native-bridge.ts";
import { AulaChannelsTab } from "../src/components/AulaChannelsTab.tsx";
import * as sched from "../src/components/AulaInboxAndSchedule.tsx";
import { BetaSnapshotPromptModal } from "../src/components/BetaSnapshotPromptModal.tsx";
import { CalendarEventsTab } from "../src/components/CalendarEventsTab.tsx";
import { OverblikCircadianHeader } from "../src/components/OverblikCircadianHeader.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import { SourceMessageModal } from "../src/components/SourceMessageModal.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-30";
const noop = () => undefined;
const flush = () => new Promise<void>((r) => setTimeout(r, 25));
const rd = (f: string) => readFileSync(resolve(__dirname, "..", f), "utf8");
const must = <X>(v: X | null | undefined): X => {
  if (!v) throw new Error("Missing fixture");
  return v;
};
const rnd = (c: unknown, p: object) => rts(h(c as never, p as never));
const ord = (s: string, toks: string) => {
  let p = -1;
  for (const t of toks.split("|")) {
    p = s.indexOf(t, p + 1);
    expect(p, t).toBeGreaterThan(-1);
  }
};
const chk = (s: string, yes: string, no = "") => {
  for (const t of yes.split("|")) if (t) expect(s).toContain(t);
  for (const t of no.split("|")) if (t) expect(s).not.toContain(t);
};
const FIX = JSON.parse(
  '{"cb":["onToggleChecked","onCopyMobilePay","onOpenUrl","onOpenIntake","onClose","onJumpToAula","onMarkSeen","onScanAttachment"],"kids":[{"id":"c-mille","userId":"u1","profileId":"p1","name":"Mille Holm","firstName":"Mille","institutionName":"Solstrålen Vuggestue","institutionCode":"VUG01","className":"Mariehønestuen","classGroupId":"g-mille"},{"id":"c-alma","userId":"u2","profileId":"p2","name":"Alma Holm","firstName":"Alma","institutionName":"Bakkebyskolen","institutionCode":"SKO01","className":"1.A","classGroupId":"g-alma"},{"id":"c-emil","userId":"u3","profileId":"p3","name":"Emil Holm","firstName":"Emil","institutionName":"Bakkebyskolen","institutionCode":"SKO01","className":"5.B","classGroupId":"g-emil"}],"ba":{"source":"prose","deadline":null,"timePlace":null,"rsvpPhone":null,"mobilePayBox":null,"amountDkk":null,"url":null,"prepLeadDays":1,"smsRsvpHref":null},"grp":{"g-mille":[{"role":"child","profileId":"bm1","fullName":"Clara V","birthday":"2024-12-18"}],"g-alma":[{"role":"child","profileId":"ba1","fullName":"Noah K","birthday":"2019-12-09"},{"role":"child","profileId":"ba2","fullName":"Ida S","birthday":"2019-12-01"}],"g-emil":[{"role":"child","profileId":"be1","fullName":"Lucas B","birthday":"2015-12-14"},{"role":"child","profileId":"be2","fullName":"Freja T","birthday":"2015-11-30"}]},"fb":{"apiUrl":"https://www.aula.dk/api/v26","todayIso":"2026-11-30","cache":{}},"uActs":[{"id":"a-m","child":"Mille","title":"Julehygge i vuggestuen","date":"2026-12-05","type":"tur","quote":"Julehygge i vuggestuen"},{"id":"a-a","child":"Alma","title":"Tilmelding luciaoptog","date":"2026-12-02","type":"svarfrist","quote":"Tilmelding luciaoptog"},{"id":"a-e","child":"Emil","title":"Betal klassekasse","date":"2026-12-09","type":"betaling","quote":"Betal klassekasse","deadline":"2026-12-01"},{"id":"a-p","child":"Mille","title":"Husk flyverdragt","date":"2026-12-03","type":"husk","quote":"Husk flyverdragt"},{"id":"a-50","child":"Alma","title":"Teatertur med 1.A","date":"2026-12-10","type":"tur","quote":"Teatertur med 1.A"},{"id":"a-51","child":"Emil","title":"Aflevér biblioteksbøger","date":"2026-12-16","type":"husk","quote":"Aflevér biblioteksbøger"}],"cActs":[{"id":"cal-m","child":"Mille","title":"Julehygge i vuggestuen","date":"2026-12-05","type":"tur","quote":"Julehygge i vuggestuen"},{"id":"cal-a","child":"Alma","title":"Luciaaften i 1.A","date":"2026-12-10","type":"tur","quote":"Luciaaften i 1.A","deadline":"2026-12-02"},{"id":"cal-e","child":"Emil","title":"Idræt flyttet til hallen","date":"2026-12-01","type":"aendring","quote":"Idræt flyttet til hallen"}],"sAct":{"source":"prose","deadline":null,"timePlace":null,"rsvpPhone":null,"mobilePayBox":null,"amountDkk":null,"url":null,"prepLeadDays":1,"smsRsvpHref":null,"id":"src-1","child":"Mille","title":"Skiftetøj","date":"2026-12-03","type":"husk","quote":"Husk skiftetøj og sutsko til Noahs fødselsdag"},"uMap":{"src-1":"uge:u-ios"},"cSeq":"2026-12-01:E:aendring,2026-12-01:A:meeting,2026-12-02:A:deadline,2026-12-03:A:foedselsdag,2026-12-04:E:meeting,2026-12-05:M:tur,2026-12-06:M:foedselsdag,2026-12-10:A:tur","sm":{"lessons":[],"meetings":[],"todayIso":"2026-11-30","nowTime":"10:00","childOrder":["Mille","Alma","Emil"]},"ov":{"todayIso":"2026-11-30","now":"2026-11-30T10:00:00+01:00","presence":[],"lunchMenus":[],"selectedChild":"ALL","showTomorrow":false,"copiedBox":null},"cal":{"todayIso":"2026-11-30","selectedChild":"ALL","meetings":[{"id":"m-e","childId":"c-emil","title":"Skole-hjem 5.B","startIso":"2026-12-04T15:15:00+01:00","endIso":"2026-12-04T15:30:00+01:00","location":"5.B","teacher":"Hanne","booked":false,"childName":"Emil"},{"id":"m-a","childId":"c-alma","title":"Skole-hjem 1.A","startIso":"2026-12-01T14:30:00+01:00","endIso":"2026-12-01T14:45:00+01:00","location":"1.A","teacher":"Mads","booked":true,"childName":"Alma"}],"birthdays":[{"profileId":"bm","name":"Clara V","childName":"Mille","nextDateIso":"2026-12-06","daysUntil":6,"turningAge":2},{"profileId":"ba","name":"Noah K","childName":"Alma","nextDateIso":"2026-12-03","daysUntil":3,"turningAge":7}]},"pres":{"status":5,"location":"Krybben","sleepIntervals":[{"startTime":"12:15:00","endTime":"13:45:00"}],"comment":"Sov 12:15-13:45"},"au":{"todayIso":"2026-11-30","childrenList":[{"id":"c-mille","userId":"u1","profileId":"p1","name":"Mille Holm","firstName":"Mille","institutionName":"Solstrålen Vuggestue","institutionCode":"VUG01","className":"Mariehønestuen","classGroupId":"g-mille"},{"id":"c-alma","userId":"u2","profileId":"p2","name":"Alma Holm","firstName":"Alma","institutionName":"Bakkebyskolen","institutionCode":"SKO01","className":"1.A","classGroupId":"g-alma"},{"id":"c-emil","userId":"u3","profileId":"p3","name":"Emil Holm","firstName":"Emil","institutionName":"Bakkebyskolen","institutionCode":"SKO01","className":"5.B","classGroupId":"g-emil"}],"threads":[],"meetings":[],"birthdays":[],"seenKeys":[],"ugeplaner":[{"id":"u-a","childId":"c-alma","childName":"Alma","weekKey":"denne_uge","isoWeek":"2026-W49","provider":"EasyIQ","plainText":"Dansk","sections":[{"heading":"Uge","body":"Dansk"}],"contentHash":"h1"},{"id":"u-e","childId":"c-emil","childName":"Emil","weekKey":"denne_uge","isoWeek":"2026-W49","provider":"EasyIQ","plainText":"Matematik","sections":[{"heading":"Uge","body":"Matematik"}],"contentHash":"h2"}],"posts":[{"postId":"p-mille","title":"Mille nyt","author":"Pæd","institution":"Solstrålen Vuggestue","groups":[],"publishedAt":"2026-11-30T10:00:00Z","childName":"Mille","bodyText":"Lur","isImportant":false,"actionable":true,"takeaway":"","attachments":[],"contentHash":"p1"},{"postId":"p-alma","title":"Alma nyt","author":"Lærer","institution":"Bakkebyskolen","groups":[],"publishedAt":"2026-11-30T10:00:00Z","childName":"Alma","bodyText":"Dansk","isImportant":false,"actionable":true,"takeaway":"","attachments":[],"contentHash":"p2"}],"lessons":[{"child":"Alma","date":"2026-12-01","subject":"Dansk","note":"08:15-09:45"},{"child":"Emil","date":"2026-12-01","subject":"Dansk","note":"08:15-09:45"}]},"sc":{"mode":"live","variant":"full","pioneer":{"schoolCode":"SKO01","schoolName":"Bakkebyskolen","status":"active","compliance":"due","claimedAt":"2026-11-20T10:00:00Z","expiresAt":"2027-07-31T23:59:59Z","lastFullFeedbackAt":null,"nextFeedbackDueAt":"2026-11-30T10:00:00Z","fullFeedbackCount":0,"daysUntilDue":0,"daysOverdue":0}},"fbReq":{"token":"ios-1","todayIso":"2026-11-30","reasonCode":"weekly_pioneer_feedback"},"iosRes":{"ok":true,"result":{"status":201,"body":"{\\"ok\\":true,\\"reportId\\":\\"rep-ios-123\\"}"}},"att":{"id":"att-ios","name":"seddel.pdf","kind":"pdf","url":"#att","ocrText":"Note: Husk skiftetøj og sutsko til Noahs fødselsdag."},"ugeObj":{"id":"u-ios","childName":"Mille","plainText":"Mandag:\\nAlma læser højt i 1.A og Emil har tysk efter frokost.\\n\\nTirsdag:\\nSang i salen og ekstra frugt til eftermiddag.\\n\\nOnsdag:\\nFælles samling i salen med sang og boglæsning.\\n\\nTorsdag:\\nMille fejrer fest. Husk skiftetøj og sutsko til Noahs fødselsdag.\\n\\nFredag:\\nFælles morgensang og oprydning inden weekend.","sections":[{"heading":"Ugeplan","body":"Mandag:\\nAlma læser højt i 1.A og Emil har tysk efter frokost.\\n\\nTirsdag:\\nSang i salen og ekstra frugt til eftermiddag.\\n\\nOnsdag:\\nFælles samling i salen med sang og boglæsning.\\n\\nTorsdag:\\nMille fejrer fest. Husk skiftetøj og sutsko til Noahs fødselsdag.\\n\\nFredag:\\nFælles morgensang og oprydning inden weekend."}]},"mod":{"mode":"demo","sessionConnected":false,"apiVersion":26}}',
);
const CB = Object.fromEntries(FIX.cb.map((k: string) => [k, noop]));
const mkA = (xs: object[]) => xs.map((x) => ({ ...FIX.ba, ...x }));
const ov = (actions: object[], checkedIds: string[], p = {}) =>
  rnd(OverblikTab, { ...CB, ...FIX.ov, actions, checkedIds, ...p });

type Fn = (e: unknown) => void;
class N {
  nodeType = 1;
  value = "";
  checked = false;
  onclick = null;
  oninput = null;
  parentNode?: N;
  childNodes: N[] = [];
  on: Record<string, Fn[]> = {};
  style: Record<string, string> = {};
  setAttribute = noop;
  removeAttribute = noop;
  removeEventListener = noop;
  constructor(
    public tagName = "",
    public data?: string,
  ) {
    if (data !== undefined) this.nodeType = 3;
  }
  removeChild(c: N) {
    this.childNodes = this.childNodes.filter((x) => x !== c);
    return c;
  }
  insertBefore(c: N, r?: N | null) {
    c.parentNode?.removeChild(c);
    c.parentNode = this;
    this.childNodes.splice(r ? this.childNodes.indexOf(r) : 1e9, 0, c);
    return c;
  }
  addEventListener(t: string, f: Fn) {
    this.on[t] = [...(this.on[t] ?? []), f];
  }
  dispatch(t: string) {
    for (const f of this.on[t] ?? [])
      f.call(this, { type: t, target: this, currentTarget: this });
  }
}
const txt = (n: N): string => n.data ?? n.childNodes.map(txt).join("");
const find = (n: N, t: string): N[] => [
  ...(n.tagName === t ? [n] : []),
  ...n.childNodes.flatMap((c) => find(c, t)),
];

describe("Build 42 3-sibling mixed household audit & iOS WebKit parity", () => {
  it("audits 3-sibling birthdays, Ugens radar + Overblik, Kalender & daycare Lur/Indbakke", async () => {
    const { bridge } = createFakeAulaBridge();
    bridge.aulaHttpRequest = async ({ url }) => {
      const g = /groupId=([^&]+)/.exec(url)?.[1] ?? "";
      const data = url.includes("page=1") ? (FIX.grp[g] ?? []) : [];
      return {
        status: 200,
        body: JSON.stringify({ status: { code: 0 }, data }),
      };
    };
    const res = await fetchBdays({ ...FIX.fb, bridge, children: FIX.kids });
    expect(res.birthdays.map((b) => b.daysUntil)).toEqual([0, 1, 9, 14, 18]);
    const bHtml = rnd(sched.ScheduleMeetingsSection, {
      ...FIX.sm,
      birthdays: [...res.birthdays].reverse(),
      matchesChild: () => true,
    });
    expect(bHtml).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
    ord(
      bHtml,
      "Freja T (Emil)|Man 30/11 · i dag|Ida S (Alma)|Tir 1/12 · i morgen|Noah K (Alma)|Ons 9/12 · om 9 d.|Lucas B (Emil)|Man 14/12 · om 14 d.|Clara V (Mille)|Fre 18/12 · om 18 d.",
    );

    const ovHtml = ov(mkA(FIX.uActs), ["a-m"]);
    const ri = ovHtml.indexOf("Ugens radar");
    const secStart = ovHtml.lastIndexOf("<section", ri);
    const collapsedRadar = ovHtml.slice(
      secStart,
      ovHtml.indexOf("</section>", ri),
    );
    chk(
      collapsedRadar,
      'aria-expanded="false"|3 på vej|+1 pak',
      "Tir 1/12|Betal klassekasse|Tilmelding luciaoptog",
    );
    chk(ovHtml, "Denne uge · Uge 49", "Vis alle");
    ord(ovHtml, "Denne uge · Uge 49|Betal klassekasse|Husk flyverdragt");
    ord(ovHtml, "Næste uge · Uge 50|Teatertur|Uge 51|Aflevér biblioteksbøger");

    const expandedActs = expandDualDateMilestones(
      mkA(FIX.uActs),
      TODAY,
      new Set(["a-m"]),
    );
    const circ = resolveCircadianPhase({
      actions: expandedActs,
      doneIds: ["a-m"],
      todayIso: TODAY,
      now: FIX.ov.now,
      showTomorrowOverride: FIX.ov.showTomorrow,
    });
    const openRadar = rnd(OverblikCircadianHeader, {
      circadian: circ,
      upcomingWeekActions: expandedActs,
      checkedIds: ["a-m"],
      defaultOpen: true,
    });
    const radarBody = openRadar.slice(openRadar.indexOf("</button>"));
    ord(radarBody, "Tir 1/12|Emil|Betal klassekasse|Ons 2/12|Alma");
    ord(radarBody, 'Tilmelding luciaoptog|Lør 5/12|Mille|aria-label="Klaret"');
    chk(radarBody, "Julehygge i vuggestuen|+1 pakke-punkter", "<button");

    const g0 = globalThis as Record<string, unknown>;
    const [prevDoc, prevRaf] = [g0.document, options.requestAnimationFrame];
    g0.document = {
      createElement: (t: string) => new N(t.toUpperCase()),
      createElementNS: (_: string, t: string) => new N(t.toUpperCase()),
      createTextNode: (d: string) => new N("#text", d),
    };
    options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
    const radarRoot = new N("DIV");
    try {
      render(
        h(OverblikCircadianHeader, {
          circadian: circ,
          upcomingWeekActions: expandedActs,
          checkedIds: ["a-m"],
        }),
        radarRoot as unknown as Element,
      );
      await flush();
      chk(txt(radarRoot), "Ugens radar|3 på vej", "Betal klassekasse");
      must(find(radarRoot, "BUTTON")[0]).dispatch("click");
      await flush();
      ord(
        txt(radarRoot),
        "Tir 1/12|Emil|Betal klassekasse|Julehygge i vuggestuen|+1 pakke-punkter",
      );
    } finally {
      render(null, radarRoot as unknown as Element);
      await flush();
      g0.document = prevDoc;
      options.requestAnimationFrame = prevRaf;
    }

    const cActs = mkA(FIX.cActs);
    const slim = (c: string) =>
      buildCal({ actions: cActs, ...FIX.cal, selectedChild: c });
    const ad = slim("ALL").map((e) => `${e.dateIso}:${e.child?.[0]}:${e.kind}`);
    expect(ad.join()).toBe(FIX.cSeq);
    const md = slim("Mille").map((e) => e.dateIso);
    expect(md.join()).toBe("2026-12-05,2026-12-06");
    const cal = rnd(CalendarEventsTab, { actions: cActs, ...FIX.cal });
    ord(
      cal,
      "Tir 1/12|Idræt flyttet til hallen|Skole-hjem 1.A|Ons 2/12|Frist: Luciaaften i 1.A|Tor 3/12|Noah K|Fre 4/12|Skole-hjem 5.B|Lør 5/12|Julehygge|Søn 6/12|Clara V|Tor 10/12|Luciaaften i 1.A",
    );

    const pres = normalizePresence(FIX.pres, must(FIX.kids[0]));
    const sfo = mergeSfo(undefined, [pres], TODAY, "14:00");
    const lur = "Lur 12:15-13:45 (1 t 30 min)";
    expect(pres.sleepSummary).toBe("12:15-13:45 (1 t 30 min)");
    chk(ov([], [], { presence: [pres], selectedChild: "Mille" }), lur);
    const ac = { ...CB, ...FIX.au, presence: [pres], sfoHistory: sfo };
    const aula = (selectedChild: string, activeSubTab = "ugeplaner") =>
      rnd(AulaChannelsTab, { ...ac, activeSubTab, selectedChild });
    chk(aula("Mille", "sfo"), lur);
    chk(aula("Mille"), "Komme &amp; Gå|post:p-mille", ">SFO<|post:p-alma");
    for (const sc of ["Alma", "Emil"])
      chk(aula(sc), `>SFO<|${sc} ·`, "Komme &amp; Gå");
  });

  it("verifies iOS WebKit SchoolPioneerCard feedback, SourceMessageModal <mark> & zoom lock", async () => {
    const g = globalThis as Record<string, unknown>;
    const [pd, pw, pr] = [g.document, g.window, options.requestAnimationFrame];
    type M = { callId: string; method: string; argsJson: string };
    const posted: M[] = [];
    const postMessage = (p: M) => {
      posted.push(p);
      (fw.__taskeroResolve as (i: string, j: string) => void)(
        p.callId,
        JSON.stringify(FIX.iosRes),
      );
    };
    const fw: Record<string, unknown> = {
      addEventListener: noop,
      removeEventListener: noop,
      webkit: { messageHandlers: { TaskeroNative: { postMessage } } },
    };
    Object.assign(g, {
      document: {
        createElement: (t: string) => new N(t.toUpperCase()),
        createElementNS: (_: string, t: string) => new N(t.toUpperCase()),
        createTextNode: (d: string) => new N("#text", d),
      },
      window: fw,
    });
    options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
    const root = new N("DIV");
    try {
      const state = { ...buildDemoState(TODAY), children: FIX.kids };
      if (state.threads[0])
        state.threads[0].bodyText = "Ring Emil på 22 33 44 55.";
      const onSendSnapshot = (
        anonymize: boolean,
        excludePrivate: boolean,
        note?: string,
      ) =>
        fbApi.submitBenchmarkBundleReport({
          bridge: nb.nativeBridge,
          token: null,
          state,
          todayIso: TODAY,
          anonymize,
          excludePrivateThreads: excludePrivate,
          note,
        });
      render(
        h(BetaSnapshotPromptModal, {
          open: true,
          state,
          todayIso: TODAY,
          onClose: noop,
          onSendSnapshot,
        }),
        root as unknown as Element,
      );
      await flush();
      const inp = must(find(root, "INPUT")[0]);
      inp.value = "Ugeplan manglede torsdag";
      inp.dispatch("input");
      await flush();
      // Preview modal must not send any network call before explicit user click.
      expect(posted.filter((p) => p.method === "aulaHttpRequest")).toHaveLength(
        0,
      );
      const confirmBtn = find(root, "BUTTON").find((b) =>
        txt(b).includes("Send beta-snapshot nu"),
      );
      must(confirmBtn).dispatch("click");
      await flush();
      const req = JSON.parse(
        posted.find((p) => p.method === "aulaHttpRequest")?.argsJson ?? "{}",
      );
      const safe = await nb.recordBetaFeedbackSubmittedSafe(nb.nativeBridge);
      expect([
        nb.isIosBridge(nb.nativeBridge),
        safe,
        req.attachAulaToken,
      ]).toEqual([true, false, false]);
      chk(
        req.body ?? "",
        '"reasonCode":"benchmark_capture"|"platform":"ios"|"deviceHash":"',
        "22 33 44 55",
      );
      chk(txt(root), "Sendt (#rep-ios-)");
    } finally {
      render(null, root as unknown as Element);
      await flush();
      Object.assign(g, { document: pd, window: pw });
      options.requestAnimationFrame = pr;
    }

    const base = buildDemoState(TODAY);
    Object.assign(must(base.ugeplaner[0]), FIX.ugeObj);
    base.actionSourceMap = { ...base.actionSourceMap, ...FIX.uMap };
    const source = {
      ...must(resolveSrc(base, FIX.sAct, "Mille")),
      attachments: [FIX.att],
    };
    const mHtml = rnd(SourceMessageModal, {
      ...CB,
      ...FIX.mod,
      source,
      bridge: createFakeAulaBridge().bridge,
    });
    chk(
      mHtml,
      'data-focused-segment="true"|Udvalgt afsnit|Vis hele ugeplanen ▾',
    );
    expect(mHtml.split("data-source-highlight").length).toBeGreaterThan(3);

    chk(rd("src/styles/app.css"), "touch-action: pan-x pan-y;");
    chk(rd("index.html"), "user-scalable=no|gesturestart");
    const swift = rd("ios/Taskero/UI/TaskeroWebViewHost.swift");
    chk(
      swift,
      "pinchGestureRecognizer?.isEnabled = false|maximumZoomScale = 1.0",
    );
  });
});
