import type {
  DeviceLlmRuntimeInfo,
  ProviderDiagnostics,
} from "../aula/telemetry-types.ts";
import type { TaskeroAppState } from "../types.ts";
import type { AnonContext } from "./bundle-anonymizer.ts";
import { scrubText } from "./bundle-anonymizer.ts";

export type EntityIdKind =
  | "CHILD"
  | "TH"
  | "POST"
  | "GRP"
  | "ATT"
  | "PROF"
  | "USR";

/** Assigns a deterministic per-bundle anonymized token (e.g. `[TH_1]`) for raw Aula entity IDs. */
export function anonEntityId(
  ctx: AnonContext,
  kind: EntityIdKind,
  raw: string | number | null | undefined,
): string {
  const clean = raw == null ? "" : String(raw).trim();
  if (!ctx.anonymize || !clean) return clean;
  if (/^\[[A-Z_]+_\d+\]$/.test(clean)) return clean;
  const mapKey = `${kind}:${clean}`;
  const existing = ctx.idTokens.get(mapKey);
  if (existing) return existing;
  let count = 0;
  for (const k of ctx.idTokens.keys()) {
    if (k.startsWith(`${kind}:`)) count += 1;
  }
  const tok = `[${kind}_${count + 1}]`;
  ctx.idTokens.set(mapKey, tok);
  return tok;
}

/** Tokenizes raw child IDs embedded inside `Provider:<childId>:denne_uge` or `<childId>:...` ugeplan IDs. */
export function tokenizeUgeplanId(ctx: AnonContext, rawId: string): string {
  if (!ctx.anonymize || !rawId) return rawId;
  const parts = rawId.split(":");
  if (parts.length >= 3) {
    const first = parts[0] ?? "";
    const last = parts[parts.length - 1] ?? "";
    if (/^\d+$/.test(first)) {
      return `${anonEntityId(ctx, "CHILD", first)}:${parts.slice(1).join(":")}`;
    }
    const childId = parts.slice(1, -1).join(":");
    return `${first}:${anonEntityId(ctx, "CHILD", childId)}:${last}`;
  }
  return anonEntityId(ctx, "CHILD", rawId);
}

/** Tokenizes `th:<id>`, `post:<id>`, `uge:<id>`, `att:<id>`, and `#att:<id>` source keys. */
export function tokenizeSourceKey(ctx: AnonContext, rawKey: string): string {
  if (!ctx.anonymize || !rawKey) return rawKey;
  const hashIdx = rawKey.indexOf("#att:");
  if (hashIdx > 0) {
    const base = tokenizeSourceKey(ctx, rawKey.slice(0, hashIdx));
    const attId = anonEntityId(ctx, "ATT", rawKey.slice(hashIdx + 5));
    return `${base}#att:${attId}`;
  }
  if (rawKey.startsWith("th:")) {
    return `th:${anonEntityId(ctx, "TH", rawKey.slice(3))}`;
  }
  if (rawKey.startsWith("post:")) {
    return `post:${anonEntityId(ctx, "POST", rawKey.slice(5))}`;
  }
  if (rawKey.startsWith("uge:")) {
    return `uge:${tokenizeUgeplanId(ctx, rawKey.slice(4))}`;
  }
  if (rawKey.startsWith("att:")) {
    return `att:${anonEntityId(ctx, "ATT", rawKey.slice(4))}`;
  }
  return rawKey;
}

const STRUCTURAL_ID_KIND: Record<string, EntityIdKind> = {
  profileId: "PROF",
  institutionProfileId: "CHILD",
  childProfileId: "CHILD",
  userId: "USR",
  groupId: "GRP",
};

/** Tokenizes numeric/opaque Aula identifier fields on structural child/group debugMeta entries. */
export function tokenizeStructuralIds(
  ctx: AnonContext,
  copy: Record<string, unknown>,
  defaultIdKind: "CHILD" | "GRP",
): Record<string, unknown> {
  if (!ctx.anonymize) return copy;
  if (typeof copy.id === "string" || typeof copy.id === "number") {
    copy.id = anonEntityId(ctx, defaultIdKind, copy.id);
  }
  for (const [field, kind] of Object.entries(STRUCTURAL_ID_KIND)) {
    const v = copy[field];
    if (typeof v === "string" || typeof v === "number") {
      copy[field] = anonEntityId(ctx, kind, v);
    }
  }
  return copy;
}

/** Scrubs widget names, route paths, and warning strings inside providerDiagnostics. */
export function scrubProviderDiagnostics(
  ctx: AnonContext,
  diag: ProviderDiagnostics | null | undefined,
): ProviderDiagnostics | null {
  if (!diag) return null;
  if (!ctx.anonymize) return diag;
  const discoveredWidgets = (diag.discoveredWidgets ?? []).map((w) => ({
    id: w.id,
    name: scrubText(ctx, w.name),
  }));
  const providers = Object.fromEntries(
    Object.entries(diag.providers ?? {}).map(([name, entry]) => [
      name,
      {
        ...entry,
        attempts: (entry.attempts ?? []).map((a) => ({
          ...a,
          route: scrubText(ctx, a.route),
        })),
        warnings: (entry.warnings ?? []).map((w) => scrubText(ctx, w)),
      },
    ]),
  ) as ProviderDiagnostics["providers"];
  return { discoveredWidgets, providers };
}

/** Scrubs error strings on native device/LLM runtime telemetry. */
export function buildScrubbedDeviceInfo(
  info: DeviceLlmRuntimeInfo | null | undefined,
  ctx: AnonContext,
): DeviceLlmRuntimeInfo | null {
  if (!info) return null;
  return {
    ...info,
    gpuInitError: info.gpuInitError ? scrubText(ctx, info.gpuInitError) : null,
    lastError: info.lastError ? scrubText(ctx, info.lastError) : null,
  };
}

/** Scrubs diagnostic log lines, including residual demo names and summary child labels. */
export function scrubDiagnosticLogLine(
  ctx: AnonContext,
  mode: TaskeroAppState["mode"],
  line: string,
): string {
  const scrubbed = scrubText(ctx, line);
  if (!ctx.anonymize) return scrubbed;
  const noDemoNames =
    mode === "live"
      ? scrubbed.replace(
          /(?<![\p{L}\d])(?:Emil|Freja)(?![\p{L}\d])/giu,
          "[Demo-barn]",
        )
      : scrubbed;
  return noDemoNames.startsWith("[Summary]")
    ? noDemoNames.replace(
        /([:\s]\s*)(?!Barn\s+[A-Z](?![\p{L}\d])|Person\s+\d+(?![\p{L}\d]))\p{Lu}[\p{L}'’-]{2,}(?=\s*:)/gu,
        "$1[Barn]",
      )
    : noDemoNames;
}
