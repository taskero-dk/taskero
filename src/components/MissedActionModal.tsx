import type { ItemType } from "skole-parser";
import { useEffect, useState } from "preact/hooks";
import {
  buildMissedActionSubmission,
  listCandidateSources,
  type MissedSourceChannel,
} from "../aula/missed-action-helper.ts";
import type { TaskeroAppState } from "../types.ts";
import { BetaJsonPreviewPanel } from "./BetaJsonPreviewPanel.tsx";
import { CheckIcon, PlusIcon, XIcon } from "./Icons.tsx";
import {
  MISSED_CHANNELS,
  MISSED_ITEM_TYPES,
  MissedPillGroup,
} from "./missed-action-fields.tsx";

export interface MissedActionModalProps {
  open: boolean;
  state: TaskeroAppState;
  defaultDateIso: string;
  accountToken: string | null;
  onClose: () => void;
  onSubmit: (params: {
    draft: ReturnType<typeof buildMissedActionSubmission>["draft"];
    report: ReturnType<typeof buildMissedActionSubmission>["report"];
    sendToBeta?: boolean;
  }) => Promise<{
    ok: boolean;
    addedLocal: boolean;
    error?: string;
    reportId?: string;
  }>;
}

export function MissedActionModal({
  open,
  state,
  defaultDateIso,
  accountToken,
  onClose,
  onSubmit,
}: MissedActionModalProps) {
  const [title, setTitle] = useState("");
  const [child, setChild] = useState("Fælles");
  const [dateIso, setDateIso] = useState(defaultDateIso);
  const [itemType, setItemType] = useState<ItemType>("husk");
  const [channel, setChannel] = useState<MissedSourceChannel>("ugeplan");
  const [sourceKey, setSourceKey] = useState("");
  const [extraNote, setExtraNote] = useState("");
  const [addToChecklist, setAddToChecklist] = useState(true);
  const [sendToBeta, setSendToBeta] = useState(false);
  const [busy, setBusy] = useState(false);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setChild(
      state.children.length === 1
        ? (state.children[0]?.firstName ?? "Fælles")
        : "Fælles",
    );
    setDateIso(defaultDateIso);
    setItemType("husk");
    setChannel("ugeplan");
    setSourceKey("");
    setExtraNote("");
    setAddToChecklist(true);
    setSendToBeta(false);
    setBusy(false);
    setDoneMsg(null);
    setErrorMsg(null);
  }, [open, defaultDateIso, state.children.length]);

  if (!open) return null;

  const candidates = listCandidateSources(state, channel, true);
  const childOptions = [...state.children.map((c) => c.firstName), "Fælles"];
  const buildCurrentSubmission = (wantBeta: boolean) =>
    buildMissedActionSubmission({
      state,
      title,
      child,
      dateIso,
      itemType,
      channel,
      sourceKey,
      extraNote,
      anonymize: true,
      addToChecklist,
      sendToBeta: wantBeta,
    });

  async function handleSave() {
    if (!title.trim()) {
      setErrorMsg("Skriv kort, hvad Taskero overså.");
      return;
    }
    if (!addToChecklist && !sendToBeta) {
      setErrorMsg("Vælg mindst én handling nedenfor.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const submission = buildCurrentSubmission(sendToBeta);
      const res = await onSubmit(submission);
      if (!res.ok && res.error) {
        setErrorMsg(
          res.addedLocal
            ? `Tilføjet til din liste, men hint kunne ikke sendes: ${res.error}`
            : res.error,
        );
        return;
      }
      const parts = [
        res.addedLocal ? "tilføjet til din liste" : null,
        res.reportId
          ? `sendt til Beta-log (#${res.reportId.slice(0, 8)})`
          : null,
      ].filter(Boolean);
      setDoneMsg(
        parts.length > 0
          ? `Gemt: ${parts.join(" og ")}. Tak!`
          : "Registreret. Tak!",
      );
    } finally {
      setBusy(false);
    }
  }

  const ctaLabel = busy
    ? "Gemmer…"
    : addToChecklist && sendToBeta
      ? "Tilføj & send til Beta-log"
      : addToChecklist
        ? "Tilføj til min liste"
        : "Send hint til Beta-log";

  return (
    <div class="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-3 backdrop-blur-xs sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="missed-action-title"
        class="paper-card max-h-[90dvh] w-full max-w-lg space-y-3.5 overflow-y-auto rounded-[22px] border border-hairline bg-card p-4 text-ink shadow-xl"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="tnum inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase text-pine dark:text-ok">
              <PlusIcon class="h-3.5 w-3.5 shrink-0" />
              <span>Overset vigtig besked</span>
            </p>
            <h2
              id="missed-action-title"
              class="mt-0.5 font-display text-base font-semibold tracking-[-0.012em] text-ink"
            >
              Mangler noget vigtigt i Taskero?
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Luk"
            class="flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-xl border border-hairline bg-tinted text-ink-muted"
          >
            <XIcon class="h-4 w-4" />
          </button>
        </div>

        <div>
          <label
            for="missed-title-input"
            class="block text-xs font-semibold text-ink"
          >
            Hvad skal huskes?
          </label>
          <input
            id="missed-title-input"
            type="text"
            value={title}
            onInput={(e) => setTitle((e.target as HTMLInputElement).value)}
            placeholder="F.eks. Husk lommelygte fredag eller Betal 30 kr."
            class="mt-1 w-full rounded-xl border border-hairline bg-tinted px-3 py-2 text-xs text-ink placeholder:text-ink-subtle outline-none focus:border-pine focus:bg-card dark:focus:border-ok"
          />
        </div>

        <div class="grid gap-3 sm:grid-cols-2">
          <MissedPillGroup
            label="Barn"
            options={childOptions.map((c) => [c, c] as [string, string])}
            value={child}
            activeClass="bg-pine text-pine-ink"
            onSelect={setChild}
          />
          <div>
            <label
              for="missed-date-input"
              class="block text-xs font-semibold text-ink"
            >
              Dato / frist
            </label>
            <input
              id="missed-date-input"
              type="date"
              value={dateIso}
              onInput={(e) => setDateIso((e.target as HTMLInputElement).value)}
              class="tnum mt-1 w-full rounded-xl border border-hairline bg-tinted px-3 py-1.5 text-xs text-ink outline-none focus:border-pine focus:bg-card dark:focus:border-ok"
            />
          </div>
        </div>

        <MissedPillGroup
          label="Kategori"
          options={MISSED_ITEM_TYPES}
          value={itemType}
          activeClass="bg-brand text-brand-ink"
          onSelect={setItemType}
        />

        <MissedPillGroup
          label="Hvor stod den i Aula?"
          options={MISSED_CHANNELS}
          value={channel}
          activeClass="border border-pine-border bg-pine-soft text-pine-soft-ink"
          onSelect={(id) => {
            setChannel(id);
            setSourceKey("");
          }}
        />

        {candidates.length > 0 && (
          <div>
            <label
              for="missed-source-select"
              class="block text-xs font-semibold text-ink"
            >
              Vælg evt. kilden (hjælper Taskero endnu hurtigere)
            </label>
            <select
              id="missed-source-select"
              value={sourceKey}
              onChange={(e) => {
                const key = (e.target as HTMLSelectElement).value;
                setSourceKey(key);
                const hit = candidates.find((c) => c.key === key);
                if (hit?.childName) setChild(hit.childName);
              }}
              class="mt-1 w-full rounded-xl border border-hairline bg-tinted px-3 py-2 text-xs text-ink outline-none focus:border-pine focus:bg-card dark:focus:border-ok"
            >
              <option value="">Ingen bestemt kilde valgt</option>
              {candidates.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label
            for="missed-note-input"
            class="block text-xs font-semibold text-ink"
          >
            Kort note / tekstudsnit (valgfri)
          </label>
          <textarea
            id="missed-note-input"
            rows={2}
            value={extraNote}
            onInput={(e) =>
              setExtraNote((e.target as HTMLTextAreaElement).value)
            }
            placeholder="F.eks. 'Husk pandelampe til fredagstur' i ugeplanen…"
            class="mt-1 w-full rounded-xl border border-hairline bg-tinted px-3 py-2 text-xs text-ink placeholder:text-ink-subtle outline-none focus:border-pine focus:bg-card dark:focus:border-ok"
          />
        </div>

        <div class="space-y-2">
          <label class="flex items-start gap-2 text-xs text-ink">
            <input
              type="checkbox"
              checked={addToChecklist}
              onChange={(e) =>
                setAddToChecklist((e.currentTarget as HTMLInputElement).checked)
              }
              class="mt-0.5 h-4 w-4 rounded accent-pine dark:accent-ok"
            />
            <span>
              Tilføj til min liste (kun lokalt i Overblik &amp; kalender)
            </span>
          </label>
          <label class="flex items-start gap-2 text-xs text-ink-muted">
            <input
              type="checkbox"
              checked={sendToBeta}
              disabled={!accountToken}
              onChange={(e) =>
                setSendToBeta((e.currentTarget as HTMLInputElement).checked)
              }
              class="mt-0.5 h-4 w-4 rounded accent-pine disabled:opacity-50 dark:accent-ok"
            />
            <span>
              Send også anonymiseret hint til Beta-log
              {!accountToken ? " (kræver Taskero-login)" : ""}
            </span>
          </label>
          {sendToBeta && (
            <div class="space-y-2 rounded-xl border border-pine-border bg-pine-soft px-3 py-2 text-[11px] text-pine-soft-ink">
              <p class="font-semibold text-ink">
                Anonymisering er altid slået til: Navne, CPR, adresser,
                telefonnumre og e-mails fjernes lokalt før afsendelse, og
                private 1:1-beskeder udelades altid.
              </p>
              <BetaJsonPreviewPanel
                getPreviewJson={() =>
                  JSON.stringify(buildCurrentSubmission(true).report, null, 2)
                }
              />
            </div>
          )}
        </div>

        {doneMsg && (
          <p class="flex items-center gap-1.5 rounded-xl border border-pine-border bg-ok-tint px-3 py-2 text-xs font-semibold text-ok-ink">
            <CheckIcon class="h-4 w-4 shrink-0" />
            <span>{doneMsg}</span>
          </p>
        )}
        {errorMsg && (
          <p class="rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-xs font-medium text-clay-ink">
            {errorMsg}
          </p>
        )}

        <button
          type="button"
          disabled={
            busy || Boolean(doneMsg) || (!addToChecklist && !sendToBeta)
          }
          onClick={() => void handleSave()}
          class="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-[13px] bg-pine px-4 py-2.5 text-xs font-semibold text-pine-ink disabled:opacity-50"
        >
          <PlusIcon class="h-4 w-4 shrink-0" />
          <span>{ctaLabel}</span>
        </button>
      </div>
    </div>
  );
}
