import { useEffect, useRef, useState } from "preact/hooks";
import type { TaskeroBridge } from "../bridge/bridge-types.ts";
import type { AulaChild } from "../types.ts";
import { buildHoldsportDemoState } from "./holdsport-demo-fixtures.ts";
import {
  clearHoldsportLocalState,
  executeHoldsportRsvp,
  loadHoldsportState,
  saveHoldsportState,
  syncHoldsportNow,
} from "./holdsport-sync.ts";
import {
  EMPTY_HOLDSPORT_STATE,
  type HoldsportActionButton,
  type HoldsportActivity,
  type HoldsportState,
} from "./holdsport-types.ts";

export interface HoldsportController {
  state: HoldsportState;
  syncing: boolean;
  notice: string | null;
  clearNotice: () => void;
  toggleDemoMode: () => void;
  connectLive: (username: string, password: string) => Promise<boolean>;
  disconnect: () => Promise<void>;
  syncNow: (background?: boolean) => Promise<void>;
  toggleProfileEnabled: (profileId: string) => void;
  linkProfileToChild: (profileId: string, childName: string | null) => void;
  toggleIncludeAdultProfile: () => void;
  toggleSyncToPhoneCalendar: () => void;
  respondToActivity: (
    activity: HoldsportActivity,
    action: HoldsportActionButton,
  ) => Promise<void>;
  wipeLocal: () => Promise<void>;
}

export function useHoldsport(params: {
  bridge: TaskeroBridge;
  aulaChildren: AulaChild[];
  todayIso: string;
}): HoldsportController {
  const { bridge, aulaChildren, todayIso } = params;
  const [state, setState] = useState<HoldsportState>(() =>
    loadHoldsportState(),
  );
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const childrenRef = useRef(aulaChildren);
  childrenRef.current = aulaChildren;

  function persistAndSet(
    updater: HoldsportState | ((prev: HoldsportState) => HoldsportState),
  ) {
    setState((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      stateRef.current = next;
      saveHoldsportState(next);
      return next;
    });
  }

  useEffect(() => {
    if (stateRef.current.mode !== "live") return;
    void bridge.holdsportHasCredentials?.().then((res) => {
      if (!res?.hasCredentials) {
        persistAndSet((prev) => ({ ...prev, connected: false }));
      } else {
        void syncNow(true);
      }
    });
  }, []);

  function toggleDemoMode() {
    setNotice(null);
    if (stateRef.current.mode === "demo") {
      clearHoldsportLocalState();
      persistAndSet(EMPTY_HOLDSPORT_STATE);
      return;
    }
    const demo = buildHoldsportDemoState(todayIso, childrenRef.current);
    persistAndSet(demo);
    setNotice("Holdsport Demo aktiveret med 0 login-oplysninger.");
  }

  async function syncNow(background = false): Promise<void> {
    if (stateRef.current.mode !== "live") return;
    setSyncing(true);
    try {
      const res = await syncHoldsportNow({
        prevState: stateRef.current,
        bridge,
        aulaChildren: childrenRef.current,
        todayIso,
        background,
      });
      persistAndSet(res.state);
      if (res.error && !background) setNotice(res.error);
    } finally {
      setSyncing(false);
    }
  }

  async function connectLive(
    username: string,
    password: string,
  ): Promise<boolean> {
    setNotice(null);
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      setNotice("Indtast både e-mail/brugernavn og adgangskode.");
      return false;
    }
    if (!bridge.holdsportSaveCredentials) {
      setNotice("Holdsport-login kræver Taskero-appen på telefonen.");
      return false;
    }
    setSyncing(true);
    try {
      const saved = await bridge.holdsportSaveCredentials(cleanUser, password);
      if (!saved.ok) {
        setNotice(
          saved.error ??
            "Kunne ikke logge ind i Holdsport. Tjek brugernavn og kodeord.",
        );
        return false;
      }
      const liveBase: HoldsportState = {
        ...EMPTY_HOLDSPORT_STATE,
        mode: "live",
        connected: true,
        includeAdultProfile: stateRef.current.includeAdultProfile,
        syncToPhoneCalendar: stateRef.current.syncToPhoneCalendar,
      };
      const synced = await syncHoldsportNow({
        prevState: liveBase,
        bridge,
        aulaChildren: childrenRef.current,
        todayIso,
      });
      persistAndSet(synced.state);
      setNotice(synced.error ?? "Holdsport forbundet lokalt på din enhed.");
      return true;
    } finally {
      setSyncing(false);
    }
  }

  async function disconnect(): Promise<void> {
    setNotice(null);
    await bridge.holdsportClearCredentials?.().catch(() => undefined);
    clearHoldsportLocalState();
    persistAndSet(EMPTY_HOLDSPORT_STATE);
  }

  function toggleProfileEnabled(profileId: string) {
    persistAndSet((prev) => ({
      ...prev,
      profiles: prev.profiles.map((p) =>
        p.profileId === profileId ? { ...p, enabled: !p.enabled } : p,
      ),
    }));
  }

  function linkProfileToChild(profileId: string, childName: string | null) {
    const matched = childName
      ? childrenRef.current.find(
          (c) => c.firstName.toLowerCase() === childName.toLowerCase(),
        )
      : null;
    persistAndSet((prev) => {
      const profiles = prev.profiles.map((p) =>
        p.profileId === profileId
          ? {
              ...p,
              linkedAulaChildId: matched?.id ?? null,
              linkedChildName: childName,
            }
          : p,
      );
      const activities = prev.activities.map((a) =>
        a.profileId === profileId
          ? {
              ...a,
              childName:
                childName ||
                profiles.find((p) => p.profileId === profileId)?.firstName ||
                a.childName,
            }
          : a,
      );
      return { ...prev, profiles, activities };
    });
  }

  function toggleIncludeAdultProfile() {
    persistAndSet((prev) => {
      const nextInclude = !prev.includeAdultProfile;
      return {
        ...prev,
        includeAdultProfile: nextInclude,
        profiles: prev.profiles.map((p) =>
          p.isAdult ? { ...p, enabled: nextInclude } : p,
        ),
      };
    });
  }

  function toggleSyncToPhoneCalendar() {
    persistAndSet((prev) => ({
      ...prev,
      syncToPhoneCalendar: !prev.syncToPhoneCalendar,
    }));
  }

  async function respondToActivity(
    activity: HoldsportActivity,
    action: HoldsportActionButton,
  ): Promise<void> {
    const res = await executeHoldsportRsvp({
      state: stateRef.current,
      bridge,
      activity,
      action,
    });
    persistAndSet(res.nextState);
    if (res.message) setNotice(res.message);
  }

  async function wipeLocal(): Promise<void> {
    await bridge.holdsportClearCredentials?.().catch(() => undefined);
    clearHoldsportLocalState();
    setState(EMPTY_HOLDSPORT_STATE);
    stateRef.current = EMPTY_HOLDSPORT_STATE;
    setNotice(null);
  }

  return {
    state,
    syncing,
    notice,
    clearNotice: () => setNotice(null),
    toggleDemoMode,
    connectLive,
    disconnect,
    syncNow,
    toggleProfileEnabled,
    linkProfileToChild,
    toggleIncludeAdultProfile,
    toggleSyncToPhoneCalendar,
    respondToActivity,
    wipeLocal,
  };
}
