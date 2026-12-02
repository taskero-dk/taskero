import {
  DEFAULT_LOCAL_MODEL,
  LOCAL_MODEL_CATALOG,
} from "../bridge/browser-fallback-bridge.ts";
import { isNativeBridge, type TaskeroBridge } from "../bridge/native-bridge.ts";
import type { LocalModelSpec } from "../types.ts";
import { TASKERO_API_BASE } from "./taskero-account-api.ts";

function isValidRemoteModel(candidate: unknown): candidate is LocalModelSpec {
  if (!candidate || typeof candidate !== "object") return false;
  const m = candidate as Record<string, unknown>;
  const fileName = typeof m.fileName === "string" ? m.fileName : "";
  const validFile =
    (m.format === "gguf" && fileName.endsWith(".gguf")) ||
    ((m.format === "litertlm" || m.format === undefined) &&
      fileName.endsWith(".litertlm"));
  if (
    typeof m.id !== "string" ||
    !m.id.trim() ||
    typeof m.name !== "string" ||
    !m.name.trim() ||
    !validFile ||
    typeof m.downloadUrl !== "string" ||
    !m.downloadUrl.startsWith("https://") ||
    typeof m.sizeBytes !== "number" ||
    !Number.isFinite(m.sizeBytes) ||
    m.sizeBytes <= 0 ||
    typeof m.sizeLabel !== "string" ||
    !m.sizeLabel.trim() ||
    typeof m.license !== "string" ||
    !m.license.trim()
  ) {
    return false;
  }
  return true;
}

function normalizeRemoteModel(model: LocalModelSpec): LocalModelSpec {
  const format = model.fileName.endsWith(".gguf") ? "gguf" : "litertlm";
  return {
    ...model,
    format,
    repoId: typeof model.repoId === "string" ? model.repoId : "",
    modelCardUrl:
      typeof model.modelCardUrl === "string"
        ? model.modelCardUrl
        : model.downloadUrl,
    minRamGb: typeof model.minRamGb === "number" ? model.minRamGb : 6,
    disableThinking:
      typeof model.disableThinking === "boolean" ? model.disableThinking : true,
  };
}

function mergeCatalog(
  remoteItems: LocalModelSpec[],
  preferRemoteOrder: boolean,
): LocalModelSpec[] {
  const out: LocalModelSpec[] = [];
  const seen = new Set<string>();
  const ordered = preferRemoteOrder
    ? [...remoteItems, ...LOCAL_MODEL_CATALOG]
    : [...LOCAL_MODEL_CATALOG, ...remoteItems];
  for (const item of ordered) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/** Fetch selectable local AI model catalog (.litertlm + Danish .gguf) with offline fallback. */
export async function fetchLocalModelCatalog(
  bridge: TaskeroBridge,
): Promise<LocalModelSpec[]> {
  const url = `${TASKERO_API_BASE}/api/model-manifest`;
  try {
    let bodyText = "";
    if (isNativeBridge(bridge)) {
      const res = await bridge.aulaHttpRequest({
        url,
        method: "GET",
        attachAulaToken: false,
      });
      if (res.status < 200 || res.status >= 300) return LOCAL_MODEL_CATALOG;
      bodyText = res.body;
    } else {
      const res = await fetch(url);
      if (!res.ok) return LOCAL_MODEL_CATALOG;
      bodyText = await res.text();
    }
    const parsed = JSON.parse(bodyText) as {
      ok?: boolean;
      source?: string;
      model?: unknown;
      models?: unknown[];
    };
    if (!parsed.ok) return LOCAL_MODEL_CATALOG;
    const remoteItems: LocalModelSpec[] = [];
    if (isValidRemoteModel(parsed.model)) {
      remoteItems.push(normalizeRemoteModel(parsed.model));
    }
    if (Array.isArray(parsed.models)) {
      for (const item of parsed.models) {
        if (isValidRemoteModel(item)) {
          remoteItems.push(normalizeRemoteModel(item));
        }
      }
    }
    if (remoteItems.length > 0) {
      return mergeCatalog(remoteItems, parsed.source === "kv");
    }
  } catch {
    // Keep bundled LOCAL_MODEL_CATALOG when offline or unreachable
  }
  return LOCAL_MODEL_CATALOG;
}

/** Fetch active open-source local model manifest from taskero.dk with offline fallback. */
export async function fetchActiveLocalModel(
  bridge: TaskeroBridge,
): Promise<LocalModelSpec> {
  const catalog = await fetchLocalModelCatalog(bridge);
  return catalog[0] ?? DEFAULT_LOCAL_MODEL;
}
