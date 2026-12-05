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

const DEFAULT_LOGIN_CODE_MESSAGE =
  "Hvis kontoen findes, er en 6-cifret loginkode sendt til din e-mail.";

/** Request a passwordless 6-digit login code sent via e-mail. */
export async function requestMobileLoginCode(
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
  }>(bridge, "/api/auth/login-code", {
    body: {
      action: "request",
      email: cleanEmail,
      device: getBridgePlatform(bridge),
    },
    fallbackError:
      "Kunne ikke sende loginkode. Tjek e-mailadressen og prøv igen.",
  });
  return data.message?.trim() || DEFAULT_LOGIN_CODE_MESSAGE;
}

/** Verify a 6-digit login code and sign in directly without password. */
export async function confirmMobileLoginCode(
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
    throw new Error("Indtast den 6-cifrede loginkode fra din e-mail.");
  }

  const data = await postAuthAction<{
    ok?: boolean;
    error?: string;
    sessionToken?: string;
    entitlement?: ServerEntitlementPayload;
  }>(bridge, "/api/auth/login-code", {
    body: {
      action: "confirm",
      email: cleanEmail,
      code: cleanCode,
      device: getBridgePlatform(bridge),
    },
    fallbackError:
      "Loginkoden er ugyldig eller udløbet. Prøv igen eller bed om en ny kode.",
  });

  if (!data.sessionToken || !data.entitlement) {
    throw new Error(data.error ?? "Kunne ikke logge ind med kode. Prøv igen.");
  }

  const next = toAccountState(data.sessionToken, data.entitlement, nowMs);
  await bridge.saveTaskeroAccount(next);
  return next;
}
