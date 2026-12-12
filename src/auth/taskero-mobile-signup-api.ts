import {
  getBridgePlatform,
  type TaskeroBridge,
} from "../bridge/native-bridge.ts";
import type { TaskeroAccountState } from "../types.ts";
import {
  postAuthAction,
  type ServerEntitlementPayload,
  toAccountState,
} from "./taskero-account-api.ts";

const DEFAULT_SIGNUP_CODE_MESSAGE =
  "Vi har sendt en 6-cifret kode til din e-mail (gyldig i 15 min.).";

/** Request a 6-digit email verification code for open-beta in-app signup or login. */
export async function requestMobileSignupCode(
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
  }>(bridge, "/api/auth/mobile-signup", {
    body: {
      action: "request",
      email: cleanEmail,
      device: getBridgePlatform(bridge),
    },
    fallbackError: "Kunne ikke sende kode. Tjek e-mailadressen og prøv igen.",
  });
  return data.message?.trim() || DEFAULT_SIGNUP_CODE_MESSAGE;
}

/** Verify a 6-digit code and create or sign in to a free open-beta account in-app. */
export async function confirmMobileSignupCode(
  bridge: TaskeroBridge,
  email: string,
  code: string,
  nowMs = Date.now(),
): Promise<TaskeroAccountState> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) {
    throw new Error("Indtast din e-mailadresse.");
  }
  const cleanCode = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new Error("Indtast den 6-cifrede kode fra din e-mail.");
  }

  const data = await postAuthAction<{
    ok?: boolean;
    error?: string;
    sessionToken?: string;
    entitlement?: ServerEntitlementPayload;
  }>(bridge, "/api/auth/mobile-signup", {
    body: {
      action: "confirm",
      email: cleanEmail,
      code: cleanCode,
      device: getBridgePlatform(bridge),
    },
    fallbackError:
      "Koden er ugyldig eller udløbet. Prøv igen eller bed om en ny kode.",
  });

  if (!data.sessionToken || !data.entitlement) {
    throw new Error(data.error ?? "Kunne ikke bekræfte kode. Prøv igen.");
  }

  const next = toAccountState(data.sessionToken, data.entitlement, nowMs);
  await bridge.saveTaskeroAccount(next);
  return next;
}
