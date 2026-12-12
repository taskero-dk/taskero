import { useEffect, useRef, useState } from "preact/hooks";
import {
  changeMobilePassword,
  confirmMobilePasswordReset,
  deleteTaskeroAccount,
  type HouseholdTaskeroAccountState,
  loginTaskeroAccount,
  logoutTaskeroAccount,
  refreshTaskeroEntitlement,
  requestMobilePasswordReset,
} from "./auth/taskero-account-api.ts";
import {
  confirmMobileLoginCode,
  requestMobileLoginCode,
} from "./auth/taskero-login-code-api.ts";
import {
  confirmMobileSignupCode,
  requestMobileSignupCode,
} from "./auth/taskero-mobile-signup-api.ts";
import type { TaskeroBridge } from "./bridge/native-bridge.ts";
import type { TaskeroAccountState } from "./types.ts";

export interface TaskeroAccountController {
  account: HouseholdTaskeroAccountState | null;
  isEntitled: boolean;
  loading: boolean;
  busy: boolean;
  error: string | null;
  demoPreview: boolean;
  setDemoPreview: (val: boolean) => void;
  login: (email: string, password: string) => Promise<void>;
  refresh: () => Promise<HouseholdTaskeroAccountState | null>;
  logout: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<string | null>;
  confirmPasswordReset: (
    email: string,
    code: string,
    newPassword: string,
  ) => Promise<boolean>;
  requestLoginCode: (email: string) => Promise<string | null>;
  confirmLoginCode: (email: string, code: string) => Promise<boolean>;
  requestMobileSignup: (email: string) => Promise<string | null>;
  confirmMobileSignup: (email: string, code: string) => Promise<boolean>;
  changePassword: (
    currentPassword: string,
    newPassword: string,
  ) => Promise<boolean>;
  deleteAccount: () => Promise<boolean>;
  clearError: () => void;
}

export function isAccountEntitled(
  account: TaskeroAccountState | null,
  nowMs = Date.now(),
): boolean {
  return Boolean(
    account?.active &&
      account.expiresAtMs > nowMs &&
      !account.mustChangePassword,
  );
}

export function useTaskeroAccount(
  bridge: TaskeroBridge,
): TaskeroAccountController {
  const [account, setAccount] = useState<HouseholdTaskeroAccountState | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demoPreview, setDemoPreview] = useState(false);

  const accountRef = useRef<HouseholdTaskeroAccountState | null>(null);
  accountRef.current = account;

  async function refresh(): Promise<HouseholdTaskeroAccountState | null> {
    const current = accountRef.current;
    if (!current) return null;
    setBusy(true);
    setError(null);
    try {
      const next = await refreshTaskeroEntitlement(bridge, current);
      setAccount(next);
      return next;
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let active = true;
    void bridge
      .getTaskeroAccount()
      .then(async (stored) => {
        if (!active) return;
        setAccount(stored);
        setLoading(false);
        if (stored) {
          const updated = await refreshTaskeroEntitlement(bridge, stored);
          if (active) setAccount(updated);
        }
      })
      .catch(() => {
        if (active) setLoading(false);
      });

    const onVisibility = () => {
      const cur = accountRef.current;
      if (
        document.visibilityState === "visible" &&
        cur &&
        Date.now() - cur.checkedAtMs > 60_000
      ) {
        void refreshTaskeroEntitlement(bridge, cur).then((next) => {
          if (active) setAccount(next);
        });
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [bridge]);

  async function runBusy<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return fallback;
    } finally {
      setBusy(false);
    }
  }

  async function login(email: string, password: string): Promise<void> {
    await runBusy(async () => {
      const next = await loginTaskeroAccount(bridge, email, password);
      setAccount(next);
      setDemoPreview(false);
    }, undefined);
  }

  async function requestLoginCode(email: string): Promise<string | null> {
    return runBusy(() => requestMobileLoginCode(bridge, email), null);
  }

  async function confirmLoginCode(
    email: string,
    code: string,
  ): Promise<boolean> {
    return runBusy(async () => {
      const next = await confirmMobileLoginCode(bridge, email, code);
      setAccount(next);
      setDemoPreview(false);
      return true;
    }, false);
  }

  async function requestMobileSignup(email: string): Promise<string | null> {
    return runBusy(() => requestMobileSignupCode(bridge, email), null);
  }

  async function confirmMobileSignup(
    email: string,
    code: string,
  ): Promise<boolean> {
    return runBusy(async () => {
      const next = await confirmMobileSignupCode(bridge, email, code);
      setAccount(next);
      setDemoPreview(false);
      return true;
    }, false);
  }

  async function requestPasswordReset(email: string): Promise<string | null> {
    return runBusy(() => requestMobilePasswordReset(bridge, email), null);
  }

  async function confirmPasswordReset(
    email: string,
    code: string,
    newPassword: string,
  ): Promise<boolean> {
    return runBusy(async () => {
      const next = await confirmMobilePasswordReset(
        bridge,
        email,
        code,
        newPassword,
      );
      setAccount(next);
      setDemoPreview(false);
      return true;
    }, false);
  }

  async function changePassword(
    currentPassword: string,
    newPassword: string,
  ): Promise<boolean> {
    const current = accountRef.current;
    if (!current) {
      setError("Du er ikke logget ind.");
      return false;
    }
    return runBusy(async () => {
      const next = await changeMobilePassword(
        bridge,
        current,
        currentPassword,
        newPassword,
      );
      setAccount(next);
      setDemoPreview(false);
      return true;
    }, false);
  }

  async function logout(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await logoutTaskeroAccount(bridge, accountRef.current);
      setAccount(null);
      setDemoPreview(false);
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount(): Promise<boolean> {
    return runBusy(async () => {
      await deleteTaskeroAccount(bridge, accountRef.current);
      accountRef.current = null;
      setAccount(null);
      setDemoPreview(false);
      return true;
    }, false);
  }

  return {
    account,
    isEntitled: isAccountEntitled(account),
    loading,
    busy,
    error,
    demoPreview,
    setDemoPreview,
    login,
    refresh,
    logout,
    requestPasswordReset,
    confirmPasswordReset,
    requestLoginCode,
    confirmLoginCode,
    requestMobileSignup,
    confirmMobileSignup,
    changePassword,
    deleteAccount,
    clearError: () => setError(null),
  };
}
