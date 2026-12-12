import type {
  HoldsportClearCredentialsResult,
  HoldsportHasCredentialsResult,
  HoldsportOpenPaymentUrlParams,
  HoldsportOpenPaymentUrlResult,
  HoldsportRequestParams,
  HoldsportRequestResult,
  HoldsportSaveCredentialsResult,
  TaskeroBridge,
} from "./bridge-types.ts";

type NativeRunner = <T>(
  method: string,
  args: unknown,
  fallbackFn: (fb: TaskeroBridge) => Promise<T>,
) => Promise<T>;

const WEB_ONLY_ERR =
  "Holdsport-login kræver Taskero-appen på telefonen. Brug evt. Holdsport Demo her.";

export function createBrowserHoldsportFallbackMethods(): Pick<
  TaskeroBridge,
  | "holdsportSaveCredentials"
  | "holdsportHasCredentials"
  | "holdsportClearCredentials"
  | "holdsportRequest"
  | "holdsportOpenPaymentUrl"
> {
  return {
    holdsportSaveCredentials: async () => ({
      ok: false,
      status: 0,
      error: WEB_ONLY_ERR,
    }),
    holdsportHasCredentials: async () => ({ hasCredentials: false }),
    holdsportClearCredentials: async () => ({ ok: true }),
    holdsportRequest: async () => ({
      status: 0,
      body: "",
      etag: null,
      retryAfter: null,
      wwwAuthenticate: null,
      error: WEB_ONLY_ERR,
    }),
    holdsportOpenPaymentUrl: async () => ({
      ok: false,
      error: WEB_ONLY_ERR,
    }),
  };
}

export function createNativeHoldsportBridgeMethods(
  run: NativeRunner,
): Pick<
  TaskeroBridge,
  | "holdsportSaveCredentials"
  | "holdsportHasCredentials"
  | "holdsportClearCredentials"
  | "holdsportRequest"
  | "holdsportOpenPaymentUrl"
> {
  return {
    holdsportSaveCredentials: (username, password) =>
      run<HoldsportSaveCredentialsResult>(
        "holdsportSaveCredentials",
        { username, password },
        (fb) =>
          fb.holdsportSaveCredentials?.(username, password) ??
          Promise.resolve({ ok: false, status: 0, error: WEB_ONLY_ERR }),
      ),
    holdsportHasCredentials: () =>
      run<HoldsportHasCredentialsResult>("holdsportHasCredentials", {}, (fb) =>
        fb.holdsportHasCredentials
          ? fb.holdsportHasCredentials()
          : Promise.resolve({ hasCredentials: false }),
      ),
    holdsportClearCredentials: () =>
      run<HoldsportClearCredentialsResult>(
        "holdsportClearCredentials",
        {},
        (fb) =>
          fb.holdsportClearCredentials
            ? fb.holdsportClearCredentials()
            : Promise.resolve({ ok: true }),
      ),
    holdsportRequest: (req: HoldsportRequestParams) =>
      run<HoldsportRequestResult>("holdsportRequest", req, (fb) =>
        fb.holdsportRequest
          ? fb.holdsportRequest(req)
          : Promise.resolve({
              status: 0,
              body: "",
              etag: null,
              retryAfter: null,
              wwwAuthenticate: null,
              error: WEB_ONLY_ERR,
            }),
      ),
    holdsportOpenPaymentUrl: (req: HoldsportOpenPaymentUrlParams) =>
      run<HoldsportOpenPaymentUrlResult>(
        "holdsportOpenPaymentUrl",
        req,
        (fb) =>
          fb.holdsportOpenPaymentUrl
            ? fb.holdsportOpenPaymentUrl(req)
            : Promise.resolve({ ok: false, error: WEB_ONLY_ERR }),
      ),
  };
}
