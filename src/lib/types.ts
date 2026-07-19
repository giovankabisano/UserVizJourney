// Shapes observed in jitsu_db.tracker_v2 (verified 2026-07-10).

export interface TrackerContextApp {
  name?: string;
  version?: string;
  build?: string;
  namespace?: string;
}

export interface TrackerContextDevice {
  id?: string;
  manufacturer?: string;
  model?: string;
  name?: string;
  type?: string;
}

export interface TrackerContext {
  app?: TrackerContextApp;
  device?: TrackerContextDevice;
  os?: { name?: string; version?: string };
  screen?: { density?: number; height?: number; width?: number };
  network?: { wifi?: boolean; bluetooth?: boolean; cellular?: boolean };
  locale?: string;
  userAgent?: string;
  timezone?: string;
  ip?: string;
  geo?: Record<string, unknown>;
}

export interface TrackerProperties {
  product_code?: string;
  client_id?: string;
  company_id?: string;
  persona_id?: string;
  requestId?: string;
  activity_name?: string;
  fragment?: string;
  name?: string;
  user_name?: string;
  employee_id?: string;
  employee_number?: string;
  sso_id?: string;
  external_code?: string;
  permissions?: string[];
  [k: string]: unknown;
}

// Raw document as returned by the API (BSON serialized to JSON).
export interface JourneyEvent {
  _id: string;
  /** display key — real `event`, or falls back to `type` (screen events have no event). */
  label: string;
  event?: string;
  type?: string;
  anonymousId?: string;
  userId?: string;
  ts: string; // ISO string of _timestamp
  properties?: TrackerProperties;
  context?: TrackerContext;
  requestIp?: string;
  /** which family the event belongs to. */
  family: "client" | "backend";
  /** full mongo document (BSON serialized to plain JSON) — shown when a row is expanded. */
  raw: Record<string, unknown>;
}

export interface JourneyResult {
  /** how the journey was queried. */
  query: { mode: "anon" | "user"; value: string };
  /** anonymousIds included (1 for anon mode; discovered for user mode). */
  anonymousIds: string[];
  /** bridge ids (userId / sso_id) used to pull backend events. */
  linkedUserIds: string[];
  /** which families were queried. */
  family: "all" | "client" | "backend";
  /** events for THIS page, newest-first (_timestamp desc). */
  events: JourneyEvent[];
  /** total events in the accumulated view (set client-side across pages). */
  totalEvents: number;
  /** true if this page filled the requested limit → there may be more. */
  hasMore: boolean;
}
