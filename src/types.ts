import type {
  ExtractedAction,
  TimetableLesson,
} from "skole-parser";

export type TaskeroPlatform = "android" | "ios" | "web";
export type AuthMode = "oauth" | "cookie" | "none";
export type StartLoginMode = "oauth" | "cookie";

export interface NoiseFlagEvent {
  id: string;
  title: string;
  normalizedTitle: string;
  stems: string[];
  wordsByStem: Record<string, string>;
  source: ExtractedAction["source"];
  type: ExtractedAction["type"];
  child: string | null;
  flaggedAt: string;
}

export interface LearnedNoiseRule {
  id: string;
  label: string;
  stems: string[];
  source: ExtractedAction["source"] | "any";
  createdAt: string;
  lastMatchedAt: string;
  matchCount: number;
}

export interface UserNoiseProfile {
  dismissedIds: string[];
  restoredIds?: string[];
  flagEvents: NoiseFlagEvent[];
  learnedRules: LearnedNoiseRule[];
}

export interface SchoolPioneerAccountStatus {
  schoolCode: string;
  schoolName: string;
  postalCode?: string;
  city?: string;
  municipality?: string;
  status: "active" | "verified" | "revoked";
  compliance: "verified" | "on_track" | "due" | "overdue" | "revoked";
  claimedAt: string;
  expiresAt: string;
  lastFullFeedbackAt: string | null;
  nextFeedbackDueAt: string;
  fullFeedbackCount: number;
  daysUntilDue: number;
  daysOverdue: number;
}

export interface TaskeroAccountState {
  token: string;
  email: string;
  plan: string;
  planLabel: string;
  expiresAt: string;
  expiresAtMs: number;
  quotedProRataDkk: number;
  active: boolean;
  checkedAtMs: number;
  isBetaFounder?: boolean;
  isLifetime?: boolean;
  mustChangePassword?: boolean;
  householdRole?: "owner" | "partner" | null;
  householdOwnerEmail?: string | null;
  canInvitePartner?: boolean;
  schoolPioneer?: SchoolPioneerAccountStatus | null;
}

export interface AulaSessionStatus {
  connected: boolean;
  authMode: AuthMode;
  expiresAt: number | null;
  lastApiVersion: number;
}

export interface AulaChild {
  id: string;
  userId: string;
  profileId: string;
  name: string;
  firstName: string;
  institutionName: string;
  institutionCode: string;
  className: string | null;
  classGroupId: string | null;
  groupIds?: string[];
  groupNames?: string[];
}

export interface AulaAttributionDebug {
  matchedChild: string | null;
  matchReason: string;
  institutionCode: string | null;
  rawKeys: string[];
  regardingChildrenRaw: unknown[];
  recipientsRaw: unknown[];
  sharedWithGroupsRaw: unknown[];
}

export interface ChildPresence {
  childId: string;
  childName: string;
  statusCode: number;
  statusLabel: string;
  location: string | null;
  checkInTime: string | null;
  checkOutTime: string | null;
  entryTime?: string | null;
  exitTime: string | null;
  exitWith: string | null;
  selfDeciderStartTime: string | null;
  selfDeciderEndTime: string | null;
  spareTimeActivity: string | null;
  sleepSummary?: string | null;
  activityType?: string | null;
  comment: string | null;
  isPickedUp: boolean;
}

export type SfoTimelineKind =
  | "checkin"
  | "location"
  | "activity"
  | "sleep"
  | "checkout"
  | "status";

export interface SfoTimelineEntry {
  time: string;
  kind: SfoTimelineKind;
  label: string;
}

export type SfoHistoryMap = Record<string, Record<string, SfoTimelineEntry[]>>;

export interface UgeplanDocument {
  id: string;
  childId: string;
  childName: string;
  weekKey: "denne_uge" | "naeste_uge";
  isoWeek: string;
  provider: string;
  plainText: string;
  sections: Array<{ heading: string; body: string }>;
  contentHash: string;
}

export interface AulaAttachment {
  id: string;
  name: string;
  kind: "pdf" | "image" | "other";
  url: string;
  ocrText?: string;
}

export interface AulaThreadItem {
  threadId: string;
  latestMessageId: string;
  subject: string;
  sender: string;
  publishedAt: string;
  childName?: string;
  debugMeta?: AulaAttributionDebug;
  bodyText: string;
  isSensitive403: boolean;
  unreadInAula: boolean;
  actionable: boolean;
  takeaway: string;
  isMenu: boolean;
  attachments: AulaAttachment[];
  contentHash: string;
}

export interface AulaPostItem {
  postId: string;
  title: string;
  author: string;
  institution: string;
  groups: string[];
  publishedAt: string;
  childName?: string;
  debugMeta?: AulaAttributionDebug;
  bodyText: string;
  isImportant: boolean;
  actionable: boolean;
  takeaway: string;
  isMenu: boolean;
  attachments: AulaAttachment[];
  googleDocLinks: string[];
  contentHash: string;
}

export interface MeetingItem {
  id: string;
  title: string;
  childId: string;
  childName: string;
  booked: boolean;
  startIso: string;
  endIso: string;
  location: string | null;
  teacher: string | null;
}

export interface ClassmateBirthday {
  profileId: string;
  name: string;
  childName: string;
  nextDateIso: string;
  daysUntil: number;
  turningAge: number | null;
}

export interface LunchMenuNote {
  postId?: string;
  threadId?: string;
  childName?: string;
  title: string;
  institution: string;
  summary: string;
  publishedAt: string;
}

export interface CalendarInfo {
  id: string;
  name: string;
  accountName: string;
  isTaskeroShared: boolean;
}

export interface CalendarUpsertItem {
  externalId: string;
  title: string;
  description: string;
  location: string | null;
  startIso: string;
  endIso: string | null;
  allDay: boolean;
  reminderDaysBefore: number;
}

export interface DeviceInfo {
  ramGb: number;
  modelPath: string | null;
  sdkInt: number;
  platform?: TaskeroPlatform;
  osVersion?: string;
  hasCalendarPerm: boolean;
  hasNotificationPerm: boolean;
  ignoringBatteryOptimizations?: boolean;
  availMemMb?: number;
  lowMemory?: boolean;
  backgroundSyncRunning?: boolean;
  otaEnabled?: boolean;
  distributionChannel?: "beta" | "play" | "ios" | "web";
}

export interface BackgroundSyncReport {
  ok: boolean;
  status: "synced" | "auth_expired" | "skipped" | "error";
  cacheHits?: number;
  cacheMisses?: number;
  llmUsed?: number;
  error?: string;
}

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

export interface SyncDiagnostics {
  lastSyncAt: string | null;
  apiVersion: number;
  channels: string[];
  providers: string[];
  cacheHits: number;
  cacheMisses: number;
  aiEngine: string;
  lastError: string | null;
  logLines: string[];
}

export interface TaskeroAppState {
  mode: "demo" | "live";
  session: AulaSessionStatus;
  children: AulaChild[];
  presence: ChildPresence[];
  lessons: TimetableLesson[];
  ugeplaner: UgeplanDocument[];
  threads: AulaThreadItem[];
  posts: AulaPostItem[];
  meetings: MeetingItem[];
  birthdays: ClassmateBirthday[];
  lunchMenus: LunchMenuNote[];
  actions: ExtractedAction[];
  manualActions: ExtractedAction[];
  checkedActionIds: string[];
  seenItemKeys: string[];
  chunkActionCache: Record<string, ExtractedAction[]>;
  attachmentTextCache: Record<string, string>;
  birthdayCache: Record<
    string,
    { fetchedAt: number; items: ClassmateBirthday[] }
  >;
  notifiedActionKeys: string[];
  selectedCalendarId: string | null;
  autoCalendarSync: boolean;
  eveningWindowEnabled: boolean;
  backgroundSyncEnabled: boolean;
  lastCalendarSyncResult: string | null;
  attributionSchemaVersion?: number;
  actionSourceMap?: Record<string, string>;
  noiseProfile?: UserNoiseProfile;
  sfoHistory?: SfoHistoryMap;
  diagnostics: SyncDiagnostics;
}

export interface BetaReportTarget {
  itemKind: "action" | "thread" | "post" | "ugeplan" | "sync_snapshot";
  title: string;
  assignedChild: string | null;
  itemData: Record<string, unknown>;
  debugMeta?: AulaAttributionDebug | null;
}
