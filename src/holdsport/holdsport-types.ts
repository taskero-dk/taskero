export type HoldsportAttendanceStatus =
  | "unknown"
  | "attending"
  | "declined"
  | "available"
  | "picked_unanswered";

export type HoldsportActivityCategory =
  | "traening"
  | "kamp"
  | "staevne"
  | "social"
  | "aflyst";

export type HoldsportMode = "off" | "demo" | "live";

export interface RawHoldsportProfile {
  id: number | string;
  firstname?: string | null;
  lastname?: string | null;
  name?: string | null;
  email?: string | false | null;
  role?: number | string | null;
  primary?: boolean | string | null;
  is_parent?: boolean | string | null;
  club?: string | boolean | null;
}

export interface RawHoldsportTeam {
  id: number | string;
  name?: string | null;
  club?: string | boolean | null;
  club_name?: string | null;
  role?: number | string | null;
  sport?: string | null;
}

export interface RawHoldsportActivityAction {
  name?: string | null;
  action_path?: string | null;
  action_method?: string | null;
  joined_status?: number | null;
  picked?: number | null;
}

export interface RawHoldsportActivityUser {
  id?: number | string | null;
  user_id?: number | string | null;
  name?: string | null;
  status?: number | null;
  status_code?: number | null;
  joined_status?: number | null;
  picked?: number | null;
  comment?: string | null;
}

export interface RawHoldsportActivity {
  id: number | string;
  name?: string | null;
  team_id?: number | string | null;
  team_name?: string | null;
  starttime?: string | null;
  endtime?: string | null;
  pickup_time?: string | null;
  place?: string | null;
  place_address?: string | null;
  comment?: string | null;
  status?: number | null;
  user_status?: number | null;
  cancelled?: boolean | string | null;
  event_type?: string | null;
  event_type_id?: number | null;
  registration_type?: number | null;
  can_respond?: boolean | null;
  actions?: RawHoldsportActivityAction[] | null;
  activities_users?: RawHoldsportActivityUser[] | null;
}

export interface RawHoldsportTask {
  id: number | string;
  activity_id?: number | string | null;
  title?: string | null;
  name?: string | null;
  description?: string | null;
  assigned_user_id?: number | string | null;
  user_id?: number | string | null;
  assigned_user_name?: string | null;
  done?: boolean | null;
}

export interface RawHoldsportNote {
  id: number | string;
  team_id?: number | string | null;
  title?: string | null;
  body?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  author_name?: string | null;
}

export interface HoldsportProfileLink {
  profileId: string;
  fullName: string;
  firstName: string;
  isAdult: boolean;
  enabled: boolean;
  linkedAulaChildId: string | null;
  linkedChildName: string | null;
  clubName: string | null;
}

export interface HoldsportActionButton {
  kind: "attend" | "decline" | "available" | "pay";
  label: string;
  method: "GET" | "POST" | "PUT";
  /** Empty string for payment actions so one-time login tokens are never persisted in state. */
  path: string;
  joinedStatus: number | null;
  picked: number | null;
  isPayment: boolean;
}

export interface HoldsportTask {
  id: string;
  activityId: number;
  title: string;
  assignedToProfile: boolean;
  assigneeName: string | null;
}

export interface HoldsportActivity {
  id: string;
  activityId: number;
  profileId: string;
  childName: string;
  teamId: number;
  teamName: string;
  rawTeamName: string;
  title: string;
  rawName: string;
  category: HoldsportActivityCategory;
  dateIso: string;
  startTime: string | null;
  endTime: string | null;
  pickupTime: string | null;
  place: string | null;
  gearHint: string | null;
  comment: string | null;
  cancelled: boolean;
  attendanceStatus: HoldsportAttendanceStatus;
  canRespond: boolean;
  hasPaymentAction: boolean;
  hasPositionalUsers: boolean;
  actions: HoldsportActionButton[];
  tasks: HoldsportTask[];
}

export interface HoldsportNote {
  id: string;
  teamId: number;
  profileId: string;
  childName: string | null;
  title: string;
  cleanText: string;
  publishedAt: string | null;
}

export interface HoldsportEtagEntry {
  etag: string;
  updatedAt: string;
}

export interface HoldsportState {
  mode: HoldsportMode;
  connected: boolean;
  includeAdultProfile: boolean;
  syncToPhoneCalendar: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  retryAfterUntilMs: number | null;
  profiles: HoldsportProfileLink[];
  activities: HoldsportActivity[];
  notes: HoldsportNote[];
  etags: Record<string, HoldsportEtagEntry>;
}

export const EMPTY_HOLDSPORT_STATE: HoldsportState = {
  mode: "off",
  connected: false,
  includeAdultProfile: false,
  syncToPhoneCalendar: false,
  lastSyncAt: null,
  lastError: null,
  retryAfterUntilMs: null,
  profiles: [],
  activities: [],
  notes: [],
  etags: {},
};
