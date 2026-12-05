import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { computeUpcomingBirthdays } from "../src/aula/aula-presence-bday-parser.ts";
import * as dm from "../src/aula/daycare-mode.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { resolveLunchMenuSource } from "../src/aula/source-message-lookup.ts";
import { AulaChannelsTab } from "../src/components/AulaChannelsTab.tsx";
import { ScheduleMeetingsSection } from "../src/components/AulaInboxAndSchedule.tsx";
import { BetaFounderPromptCard } from "../src/components/BetaFounderPromptCard.tsx";
import { BetaSnapshotPromptModal } from "../src/components/BetaSnapshotPromptModal.tsx";
import { OverblikEmptyCard } from "../src/components/OverblikCircadianHeader.tsx";
import { OverblikHeroCard } from "../src/components/OverblikHeroCard.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import { OverblikWeekGroups } from "../src/components/OverblikWeekGroups.tsx";
import { SchoolHighlightsStrip } from "../src/components/SchoolHighlightsStrip.tsx";
import { SchoolPioneerCard } from "../src/components/SchoolPioneerCard.tsx";
import { SfoWeekCard } from "../src/components/SfoWeekCard.tsx";
import type { AulaChild, ChildPresence } from "../src/types.ts";

const TODAY = "2026-11-28";
const DEMO = buildDemoState(TODAY);
const noop = () => undefined;
const okAsync = async () => ({ ok: true });
const c = (C: unknown, p: object, y: string, n = "") => {
  const html = renderToString(h(C as never, p as never));
  for (const t of y.split("|")) if (t) expect(html).toContain(t);
  for (const t of n.split("|")) if (t) expect(html).not.toContain(t);
};
const CB_KEYS =
  "onToggleChecked|onCopyMobilePay|onOpenUrl|onOpenIntake|onMarkSeen|onScanAttachment|onToggleWeek|renderCard";
const CB = Object.fromEntries(CB_KEYS.split("|").map((k) => [k, noop]));
const F = JSON.parse(
  '{"kids":[{"id":"m","userId":"um","profileId":"pm","name":"Mille Holm","firstName":"Mille","institutionName":"Solstrålen Vuggestue","institutionCode":"VUG","className":"Mariehønestuen","classGroupId":"gm"},{"id":"v","userId":"uv","profileId":"pv","name":"Vilde Holm","firstName":"Vilde","institutionName":"Skovbørnehaven Egern","institutionCode":"BHV","className":"Rød stue","classGroupId":"gv"},{"id":"e","userId":"ue","profileId":"pe","name":"Emil Holm","firstName":"Emil","institutionName":"Bakkebyskolen","institutionCode":"SKO","className":"2.A","classGroupId":"ge"}],"lesson":{"child":"Emil","date":"2026-11-30","subject":"Dansk","note":"08:15-09:45"},"pio":{"pioneer":{"schoolCode":"VUG","schoolName":"Solstrålen","status":"active","compliance":"due","claimedAt":"2026-11-28","expiresAt":"2027-07-31","lastFullFeedbackAt":null,"nextFeedbackDueAt":"2026-11-28","fullFeedbackCount":0,"daysUntilDue":0,"daysOverdue":0},"mode":"live","variant":"full"},"hl":[{"id":"hl-1","date":"2026-11-30","child":"Mille","title":"Julehygge","source":"ugeplan"}],"hero":{"todayIso":"2026-11-28","showTomorrow":true,"focusIsoOverride":"2026-11-30","pendingActions":[],"doneCount":1,"schoolHighlights":[{"id":"hl-1","date":"2026-11-30","child":"Mille","title":"Julehygge","source":"ugeplan"}]},"emp":{"showAll":false,"phase":"night_calm","hiddenInPhaseCount":0,"unassignedCount":0,"todayIso":"2026-11-28","focusIso":"2026-11-30"},"wg":{"groups":[{"key":"2026-W49","label":"Næste uge · Uge 49","rangeLabel":"","items":[],"defaultCollapsed":false}],"collapsedWeeks":{},"isDaycareOnly":true},"ov":{"todayIso":"2026-11-28","now":"2026-11-28T14:00:00+01:00","checkedIds":[],"lessons":[],"ugeplaner":[],"lunchMenus":[],"selectedChild":"Mille","showTomorrow":true,"copiedBox":null},"b":[{"profileId":"b1","name":"Clara Vestergaard","birthday":"2023-12-05"},{"profileId":"b2","name":"Noah K","birthday":"2018-12-06"}],"sfoEmpty":{"todayIso":"2026-11-28","childrenList":[],"presence":[],"selectedChild":"ALL"},"lunchIn":{"posts":[],"threads":[],"children":[],"attachmentTextCache":{}},"lunchMenu":{"title":"Mad","institution":"","summary":"Grød","publishedAt":"2026-11-28"},"mkB":{"lessons":[],"meetings":[],"todayIso":"2026-11-28","nowTime":"12:00"},"strip":{"highlights":[{"id":"hl-1","date":"2026-11-30","child":"Mille","title":"Julehygge","source":"ugeplan"}],"variant":"week","isDaycareOnly":true},"plan":{"id":"u-e","childId":"e","childName":"Emil","weekKey":"naeste_uge"},"act":{"id":"dc-1","child":"Mille","title":"Husk flyverdragt","date":"2026-11-30","type":"husk","deadline":null},"ch":{"todayIso":"2026-11-28","lessons":[],"ugeplaner":[],"threads":[],"seenKeys":[],"selectedChild":"ALL"},"post":{"postId":"p-dc","childName":"Mille"},"pres":[{"childId":"m","childName":"Mille","statusCode":5,"statusLabel":"Sover","location":"Krybben","spareTimeActivity":null,"sleepSummary":"12:00-13:30","comment":"Sov godt","isPickedUp":false},{"childId":"v","childName":"Vilde","statusCode":3,"statusLabel":"Til stede","location":"Legeplads","spareTimeActivity":null,"sleepSummary":null,"comment":"God dag","isPickedUp":false},{"childId":"e","childName":"Emil","statusCode":3,"statusLabel":"Til stede","location":"SFO","spareTimeActivity":null,"sleepSummary":null,"comment":"Fin dag","isPickedUp":false},{"childId":"e","childName":"Emil","statusCode":7,"statusLabel":"I SFO","location":"SFO","spareTimeActivity":null,"sleepSummary":null,"comment":null,"isPickedUp":false}],"expInst":[true,true,true,false,false],"expScope":["daycare","mixed","daycare","school",false,true]}',
);
const [MILLE, VILDE, EMIL] = F.kids as [AulaChild, AulaChild, AulaChild];
const [PLAN, ACT] = [
  { ...DEMO.ugeplaner[0], ...F.plan },
  { ...DEMO.actions[0], ...F.act },
];
const P = DEMO.presence[0] as ChildPresence;
const [pM, pV, pE, pSfo] = F.pres.map((x: object) => ({ ...P, ...x }));

describe("Build 43 daycare Komme & Gå UI parity", () => {
  it("detects daycare, mixed, and school scopes cleanly", () => {
    const names =
      "Solstrålen Vuggestue|Skovbhv Nord|Børnehuset Eg|Børnehaveklasse 0.A|Bakkebyskolen SFO";
    expect(names.split("|").map(dm.isDaycareInstitutionName)).toEqual(
      F.expInst,
    );
    const mix = {
      childrenList: [MILLE, EMIL],
      lessons: [F.lesson],
      ugeplaner: [PLAN],
      presence: [pM, pSfo],
    };
    const dc = {
      childrenList: [MILLE, VILDE],
      lessons: [],
      ugeplaner: [],
      presence: [pM],
    };
    const sc = (s: string, o = mix) =>
      dm.resolvePresenceScope({ ...o, selectedChild: s });
    const [dE, dM] = [
      dm.isChildDaycare({ child: EMIL, presence: [pSfo] }),
      dm.isChildDaycare({ child: MILLE, presence: [pM] }),
    ];
    expect([sc("ALL", dc), sc("ALL"), sc("Mille"), sc("Emil"), dE, dM]).toEqual(
      F.expScope,
    );
  });

  it("renders AulaChannelsTab and SfoWeekCard parity across families", () => {
    const p0 = DEMO.posts[0];
    if (!p0) throw new Error("Missing demo post");
    const base = {
      ...DEMO,
      ...CB,
      ...F.ch,
      childrenList: [MILLE, VILDE],
      posts: [{ ...p0, ...F.post }],
      presence: [pM, pV],
    };
    const mix = {
      ...base,
      childrenList: [MILLE, EMIL],
      lessons: [F.lesson],
      ugeplaner: [PLAN],
      presence: [pM, pE],
    };
    const Ch = AulaChannelsTab;
    c(
      Ch,
      { ...base, activeSubTab: "ugeplaner" },
      "grid-cols-2|Komme &amp; Gå",
      ">Ugeplaner<|>Skema<|>SFO<",
    );
    c(
      Ch,
      { ...base, activeSubTab: "sfo" },
      "Note fra institution/forælder: Sov godt|Opdateres automatisk i åbningstiden",
      "SFO-ugen|SFO-tiden",
    );
    c(
      Ch,
      { ...mix, activeSubTab: "sfo" },
      "grid-cols-4|>Komme &amp; Gå<|Note fra institution/forælder: Sov godt|SFO-ugen · Komme &amp; Gå|Note fra SFO/forælder: Fin dag",
    );
    c(Ch, { ...mix, selectedChild: "Emil" }, ">SFO<", "Komme &amp; Gå");
    c(
      SfoWeekCard,
      F.sfoEmpty,
      "Ingen fremmøde- eller komme/gå-data fundet endnu. Synkronisér med Aula for at hente dagens overblik.",
    );
  });

  it("adapts Overblik cards for daycare-only without changing school copy", () => {
    const hb = { ...F.hero, doneActions: [ACT] };
    const [H, E, W, O] = [
      OverblikHeroCard,
      OverblikEmptyCard,
      OverblikWeekGroups,
      OverblikTab,
    ];
    c(
      H,
      { ...hb, presence: [pM], isDaycareOnly: true },
      "Forbered næste dag · Mandag|Alt er parat til næste dag 🎉|I institutionen næste dag",
      "skoledag|På skolen",
    );
    c(
      H,
      { ...hb, presence: [pE] },
      "Forbered næste skoledag · Mandag|Alt er parat til næste skoledag 🎉|På skolen næste skoledag",
    );
    c(
      E,
      { ...F.emp, doneActions: [ACT], isDaycareOnly: true },
      "Alt er parat til næste dag — godnat 🎉",
      "skoledag",
    );
    c(SchoolHighlightsStrip, F.strip, "I institutionen", "På skolen");
    c(
      W,
      { ...F.wg, ...CB, highlightsByWeek: new Map([["2026-W49", F.hl]]) },
      "1 i institutionen|I institutionen",
      "i skolen|På skolen",
    );
    c(
      O,
      { ...F.ov, ...CB, childrenList: [MILLE], actions: [ACT], presence: [pM] },
      "Forbered næste dag · Mandag",
      "skoledag|På skolen",
    );
  });

  it("emits Kammerat/stue birthdays, neutral Beta copy, and Aula fallback", () => {
    const b = (child: AulaChild, childName: string, contact: unknown) =>
      computeUpcomingBirthdays({
        contacts: [contact as never],
        childName,
        todayIso: TODAY,
        child,
      });
    const [dcB, scB] = [b(MILLE, "Mille", F.b[0]), b(EMIL, "Emil", F.b[1])];
    expect([dcB.actions[0]?.title, scB.actions[0]?.title]).toEqual([
      "Kammerat Clara (3 år) har fødselsdag",
      "Klassekammerat Noah (8 år) har fødselsdag",
    ]);
    expect(dcB.actions[0]?.quote).toContain(
      "Milles stue har fødselsdag d. 5/12.",
    );
    const mk = { ...F.mkB, matchesChild: () => true };
    const bs = (birthdays: unknown, presenceScope: string, y: string) =>
      c(ScheduleMeetingsSection, { ...mk, birthdays, presenceScope }, y);
    bs(dcB.birthdays, "daycare", "Fødselsdage på stuen");
    bs([...dcB.birthdays, ...scB.birthdays], "mixed", ">Fødselsdage<");
    bs(scB.birthdays, "school", "Klassekammeraters fødselsdage");
    c(BetaFounderPromptCard, { onOpen: noop }, "synk og komme/gå-status");
    const mP = { open: true, onClose: noop, onSendSnapshot: okAsync };
    c(
      BetaSnapshotPromptModal,
      mP,
      "synk og komme/gå-status|f.eks. manglende komme/gå-sted",
    );
    c(
      SchoolPioneerCard,
      { ...F.pio, onSendWeeklyFeedback: okAsync },
      "Noget der drillede i ugens overblik denne uge? (valgfri)",
    );
    expect(resolveLunchMenuSource(F.lunchIn, F.lunchMenu).senderOrAuthor).toBe(
      "Aula",
    );
  });
});
