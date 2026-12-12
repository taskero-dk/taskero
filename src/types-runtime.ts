export type GemmaTransferState =
  | "idle"
  | "downloading"
  | "copying"
  | "ready"
  | "error"
  | "cancelled";

export type AppUpdateState =
  | "idle"
  | "checking"
  | "up_to_date"
  | "available"
  | "browser_opened"
  | "downloading"
  | "verifying"
  | "ready_to_install"
  | "needs_install_permission"
  | "installing"
  | "error";

export interface AppUpdateStatus {
  state: AppUpdateState;
  currentVersionCode: number;
  currentVersionName: string;
  availableVersionCode: number | null;
  availableVersionName: string | null;
  sizeBytes: number;
  bytesDownloaded: number;
  percent: number;
  uploadedAt: string | null;
  canInstallPackages: boolean;
  hasDownloadedApk: boolean;
  otaEnabled?: boolean;
  error: string | null;
}

export interface LocalModelSpec {
  id: string;
  name: string;
  fileName: string;
  format: "litertlm" | "gguf";
  repoId: string;
  downloadUrl: string;
  modelCardUrl: string;
  sizeBytes: number;
  sizeLabel: string;
  license: string;
  minRamGb: number;
  disableThinking: boolean;
  sha256?: string;
  badge?: string;
  description?: string;
}

export interface GemmaModelStatus {
  state: GemmaTransferState;
  bytesDownloaded: number;
  totalBytes: number;
  percent: number;
  onWifi: boolean;
  freeMb: number;
  modelPath: string | null;
  modelName: string | null;
  modelId?: string | null;
  modelLabel?: string | null;
  installedFiles?: string[];
  error: string | null;
  downloadUrl: string;
}
