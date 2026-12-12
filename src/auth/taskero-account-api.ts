import {
  getBridgePlatform,
  isNativeBridge,
  type TaskeroBridge,
} from "../bridge/native-bridge.ts";
import type {
  SchoolPioneerAccountStatus,
  TaskeroAccountState,
} from "../types.ts";

export const TASKERO_API_BASE = "https://taskero.dk";
export const TASKERO_PRIVACY_URL = `${TASKERO_API_BASE}/privatliv`;
export const TASKERO_TERMS_URL = `${TASKERO_API_BASE}/vilkaar`;

export type HouseholdRole = "owner" | "partner";

export interface HouseholdTaskeroAccountState extends TaskeroAccountState {
  householdRole?: HouseholdRole | null;
  householdOwnerEmail?: string | null;
  canInvitePartner?: boolean;
}

export interface ServerEntitlementPayload {
  active: boolean;
  userId: string;
  email: string;
  plan: string;
  planLabel: string;
  expiresAt: string;
  daysRemaining: number;
  quotedProRataDkk: number;
  isBetaFounder?: boolean;
  isLifetime?: boolean;
  mustChangePassword?: boolean;
  householdRole?: HouseholdRole | null;
  householdOwnerEmail?: string | null;
  canInvitePartner?: boolean;
  schoolPioneer?: SchoolPioneerAccountStatus | null;
}

const OFFLINE_ERROR =
  "Ingen netværksforbindelse til taskero.dk. Tjek internetforbindelsen og prøv igen.";
const SERVER_ERROR =
  "Taskero-serveren svarer ikke lige nu. Prøv igen om et øjeblik.";
const RATE_LIMIT_ERROR =
  "For mange forsøg lige nu. Vent et øjeblik og prøv igen.";
const DEFAULT_RESET_MESSAGE =
  "Hvis kontoen findes, er en 6-cifret engangskode sendt til din e-mail.";

async function performTaskeroRequest(
  bridge: TaskeroBridge,
  path: string,
  opts: {
    method: "GET" | "POST" | "DELETE";
    token?: string;
    body?: Record<string, unknown>;
  },
): Promise<{ status: number; body: string }> {
  const url = `${TASKERO_API_BASE}${path}`;
  const headers: Record<string, string> = {};
  if (opts.token) {
    headers.Authorization = `Bearer ${opts.token}`;
  }
  if (opts.body) {
    headers["Content-Type"] = "application/json";
  }

  if (isNativeBridge(bridge)) {
    const res = await bridge.aulaHttpRequest({
      url,
      method: opts.method,
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      attachAulaToken: false,
    });
    return { status: res.status, body: res.body };
  }

  try {
    const res = await fetch(url, {
      method: opts.method,
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    return { status: res.status, body: await res.text() };
  } catch {
    return { status: 0, body: "" };
  }
}

export async function postAuthAction<
  T extends { ok?: boolean; error?: string },
>(
  bridge: TaskeroBridge,
  path: string,
  opts: {
    token?: string;
    body: Record<string, unknown>;
    fallbackError: string;
  },
): Promise<T> {
  const res = await performTaskeroRequest(bridge, path, {
    method: "POST",
    token: opts.token,
    body: opts.body,
  });
  if (res.status === 0) throw new Error(OFFLINE_ERROR);

  let data = {} as T;
  try {
    data = JSON.parse(res.body) as T;
  } catch {
    data = {} as T;
  }

  if (res.status < 200 || res.status >= 300 || !data.ok) {
    const fallback =
      res.status === 429
        ? RATE_LIMIT_ERROR
        : res.status >= 500
          ? SERVER_ERROR
          : opts.fallbackError;
    throw new Error(data.error ?? fallback);
  }
  return data;
}

export function toAccountState(
  token: string,
  entitlement: ServerEntitlementPayload,
  nowMs: number,
): HouseholdTaskeroAccountState {
  const parsedExp = Date.parse(entitlement.expiresAt) || 0;
  const expiresAtMs = entitlement.active ? parsedExp : 0;
  const ownerEmail =
    typeof entitlement.householdOwnerEmail === "string"
      ? entitlement.householdOwnerEmail.trim().toLowerCase()
      : "";
  return {
    token,
    email: entitlement.email,
    plan: entitlement.plan,
    planLabel: entitlement.planLabel,
    expiresAt: entitlement.expiresAt,
    expiresAtMs,
    quotedProRataDkk: entitlement.quotedProRataDkk,
    active: Boolean(entitlement.active && expiresAtMs > nowMs),
    checkedAtMs: nowMs,
    isBetaFounder: Boolean(entitlement.isBetaFounder),
    isLifetime: Boolean(entitlement.isLifetime),
    mustChangePassword: Boolean(entitlement.mustChangePassword),
    ...(entitlement.householdRole === "owner" ||
    entitlement.householdRole === "partner"
      ? { householdRole: entitlement.householdRole }
      : {}),
    ...(ownerEmail ? { householdOwnerEmail: ownerEmail } : {}),
    ...(typeof entitlement.canInvitePartner === "boolean"
      ? { canInvitePartner: entitlement.canInvitePartner }
      : {}),
    ...(entitlement.schoolPioneer
      ? { schoolPioneer: entitlement.schoolPioneer }
      : {}),
  };
}

/** Log in to Taskero backend and store active account entitlement locally. */
export async function loginTaskeroAccount(
  bridge: TaskeroBridge,
  email: string,
  password: string,
  nowMs = Date.now(),
): Promise<HouseholdTaskeroAccountState> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password) {
    throw new Error("Indtast både e-mail og adgangskode.");
  }

  const data = await postAuthAction<{
    ok?: boolean;
    error?: string;
    sessionToken?: string;
    entitlement?: ServerEntitlementPayload;
  }>(bridge, "/api/auth/login", {
    body: {
      email: cleanEmail,
      password,
      device: getBridgePlatform(bridge),
      supportsPasswordChange: true,
    },
    fallbackError: "Kunne ikke logge ind. Tjek din e-mail og adgangskode.",
  });

  if (!data.sessionToken || !data.entitlement) {
    throw new Error(
      data.error ?? "Kunne ikke logge ind. Tjek din e-mail og adgangskode.",
    );
  }

  const next = toAccountState(data.sessionToken, data.entitlement, nowMs);
  await bridge.saveTaskeroAccount(next);
  return next;
}

/** Request a 6-digit password-reset code sent via e-mail. */
export async function requestMobilePasswordReset(
  bridge: TaskeroBridge,
  email: string,
): Promise<string> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) {
    throw new Error("Indtast din e-mailadresse.");
  }
  const data = await postAuthAction<{
    ok?: boolean;
    error?: string;
    message?: string;
  }>(bridge, "/api/auth/password-reset", {
    body: {
      action: "request",
      email: cleanEmail,
      device: getBridgePlatform(bridge),
    },
    fallbackError:
      "Kunne ikke sende engangskode. Tjek e-mailadressen og prøv igen.",
  });
  return data.message?.trim() || DEFAULT_RESET_MESSAGE;
}

/** Confirm a 6-digit reset code, set a new password, and log in immediately. */
export async function confirmMobilePasswordReset(
  bridge: TaskeroBridge,
  email: string,
  code: string,
  newPassword: string,
  nowMs = Date.now(),
): Promise<TaskeroAccountState> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) {
    throw new Error("Indtast din e-mailadresse.");
  }
  const cleanCode = code.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new Error("Indtast den 6-cifrede engangskode fra din e-mail.");
  }
  if (newPassword.length < 8 || newPassword.length > 128) {
    throw new Error("Den nye adgangskode skal være på 8–128 tegn.");
  }

  await postAuthAction(bridge, "/api/auth/password-reset", {
    body: {
      action: "confirm",
      email: cleanEmail,
      code: cleanCode,
      newPassword,
      device: getBridgePlatform(bridge),
    },
    fallbackError:
      "Koden er ugyldig eller udløbet. Prøv igen eller bed om en ny kode.",
  });
  return loginTaskeroAccount(bridge, cleanEmail, newPassword, nowMs);
}

/** Replace a temporary password while signed in and clear mustChangePassword locally. */
export async function changeMobilePassword(
  bridge: TaskeroBridge,
  current: TaskeroAccountState,
  currentPassword: string,
  newPassword: string,
): Promise<TaskeroAccountState> {
  if (!currentPassword) {
    throw new Error("Indtast din midlertidige adgangskode.");
  }
  if (newPassword.length < 8 || newPassword.length > 128) {
    throw new Error("Den nye adgangskode skal være på 8–128 tegn.");
  }

  await postAuthAction(bridge, "/api/auth/password", {
    token: current.token,
    body: { currentPassword, newPassword },
    fallbackError:
      "Kunne ikke gemme ny adgangskode. Tjek din midlertidige adgangskode.",
  });

  const next: TaskeroAccountState = { ...current, mustChangePassword: false };
  await bridge.saveTaskeroAccount(next);
  return next;
}

/** Refresh entitlement from taskero.dk; wipe on 401 and allow offline grace before expiry. */
export async function refreshTaskeroEntitlement(
  bridge: TaskeroBridge,
  current: HouseholdTaskeroAccountState,
  nowMs = Date.now(),
): Promise<HouseholdTaskeroAccountState | null> {
  const res = await performTaskeroRequest(bridge, "/api/auth/entitlement", {
    method: "GET",
    token: current.token,
  });

  if (res.status === 401) {
    await bridge.saveTaskeroAccount(null);
    return null;
  }

  if (res.status === 200) {
    try {
      const data = JSON.parse(res.body) as {
        ok?: boolean;
        entitlement?: ServerEntitlementPayload;
      };
      if (data.ok && data.entitlement) {
        const next = toAccountState(current.token, data.entitlement, nowMs);
        await bridge.saveTaskeroAccount(next);
        return next;
      }
    } catch {
      // fall through to offline grace check
    }
  }

  // Network error, timeout, or 5xx: preserve local deadline without false lockout
  return {
    ...current,
    active: current.expiresAtMs > nowMs,
  };
}

/** Sign out of the Taskero account on backend (best-effort) and clear local state. */
export async function logoutTaskeroAccount(
  bridge: TaskeroBridge,
  current: TaskeroAccountState | null,
): Promise<void> {
  if (current?.token) {
    try {
      await performTaskeroRequest(bridge, "/api/auth/logout", {
        method: "POST",
        token: current.token,
      });
    } catch {
      // always clear local credentials even when offline
    }
  }
  await bridge.saveTaskeroAccount(null);
}

/** Permanently delete the authenticated Taskero account on backend and clear local credentials. */
export async function deleteTaskeroAccount(
  bridge: TaskeroBridge,
  current: TaskeroAccountState | null,
): Promise<void> {
  if (!current?.token) {
    throw new Error("Du er ikke logget ind med en Taskero-konto.");
  }
  const res = await performTaskeroRequest(bridge, "/api/auth/account", {
    method: "DELETE",
    token: current.token,
  });
  if (res.status === 0) throw new Error(OFFLINE_ERROR);

  let data: { ok?: boolean; deleted?: boolean; error?: string } = {};
  try {
    data = JSON.parse(res.body) as typeof data;
  } catch {
    data = {};
  }

  if (res.status < 200 || res.status >= 300 || !data.ok) {
    const fallback =
      res.status === 429
        ? RATE_LIMIT_ERROR
        : res.status >= 500
          ? SERVER_ERROR
          : "Kunne ikke slette din konto. Prøv igen eller kontakt hej@taskero.dk.";
    throw new Error(data.error ?? fallback);
  }
  await bridge.saveTaskeroAccount(null);
}
