import { scrubSensitiveCredentials } from "../auth/bundle-anonymizer.ts";
import { loadHoldsportState, saveHoldsportState } from "./holdsport-storage.ts";

export interface LocalBackupHoldsportProfileLink {
  profileId: string;
  enabled: boolean;
  linkedAulaChildId: string | null;
  linkedChildName: string | null;
}

export interface LocalBackupHoldsportPrefs {
  includeAdultProfile: boolean;
  syncToPhoneCalendar: boolean;
  profileLinks: LocalBackupHoldsportProfileLink[];
}

/** Exports non-credential Holdsport preferences and child links for local backup. */
export function buildHoldsportBackupPrefs():
  | LocalBackupHoldsportPrefs
  | undefined {
  const hs = loadHoldsportState();
  const profileLinks = hs.profiles
    .filter((p) => typeof p.profileId === "string" && p.profileId.trim())
    .map((p) => ({
      profileId: p.profileId.trim(),
      enabled: Boolean(p.enabled),
      linkedAulaChildId: p.linkedAulaChildId ?? null,
      linkedChildName: p.linkedChildName ?? null,
    }));
  if (
    !hs.includeAdultProfile &&
    !hs.syncToPhoneCalendar &&
    profileLinks.length === 0
  ) {
    return undefined;
  }
  return {
    includeAdultProfile: Boolean(hs.includeAdultProfile),
    syncToPhoneCalendar: Boolean(hs.syncToPhoneCalendar),
    profileLinks,
  };
}

/** Validates and scrubs Holdsport backup preferences (zero credentials or URLs). */
export function sanitizeHoldsportBackupPrefs(
  raw: unknown,
): LocalBackupHoldsportPrefs | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const links = Array.isArray(r.profileLinks)
    ? r.profileLinks
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(item && typeof item === "object") &&
            typeof (item as Record<string, unknown>).profileId === "string" &&
            ((item as Record<string, unknown>).profileId as string).trim()
              .length > 0,
        )
        .map((item) => ({
          profileId: (item.profileId as string).trim(),
          enabled: item.enabled !== false,
          linkedAulaChildId:
            typeof item.linkedAulaChildId === "string" &&
            item.linkedAulaChildId.trim()
              ? item.linkedAulaChildId.trim()
              : null,
          linkedChildName:
            typeof item.linkedChildName === "string" &&
            item.linkedChildName.trim()
              ? scrubSensitiveCredentials(item.linkedChildName.trim())
              : null,
        }))
    : [];
  return {
    includeAdultProfile: Boolean(r.includeAdultProfile),
    syncToPhoneCalendar: Boolean(r.syncToPhoneCalendar),
    profileLinks: links,
  };
}

/** Merges imported Holdsport preferences and child links into local Holdsport storage. */
export function applyHoldsportBackupPrefs(
  prefs: LocalBackupHoldsportPrefs,
): void {
  const cur = loadHoldsportState();
  const byId = new Map(prefs.profileLinks.map((l) => [l.profileId, l]));
  const existingIds = new Set(cur.profiles.map((p) => p.profileId));
  const updatedProfiles = cur.profiles.map((p) => {
    const patch = byId.get(p.profileId);
    return patch
      ? {
          ...p,
          enabled: patch.enabled,
          linkedAulaChildId: patch.linkedAulaChildId,
          linkedChildName: patch.linkedChildName,
        }
      : p;
  });
  for (const link of prefs.profileLinks) {
    if (existingIds.has(link.profileId)) continue;
    updatedProfiles.push({
      profileId: link.profileId,
      fullName: link.linkedChildName ?? `Profil ${link.profileId}`,
      firstName: link.linkedChildName ?? `Profil ${link.profileId}`,
      isAdult: false,
      enabled: link.enabled,
      linkedAulaChildId: link.linkedAulaChildId,
      linkedChildName: link.linkedChildName,
      clubName: null,
    });
  }
  saveHoldsportState({
    ...cur,
    includeAdultProfile: prefs.includeAdultProfile,
    syncToPhoneCalendar: prefs.syncToPhoneCalendar,
    profiles: updatedProfiles,
  });
}
