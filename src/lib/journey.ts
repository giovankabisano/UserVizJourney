import type { Document, Filter } from "mongodb";
import { findEvents, discoverIdentity } from "./jitsu-repo";
import { trackerCollection, maxTimeMs } from "./mongo";
import { stepKeyStage, stepMatch } from "./funnel";
import type { JourneyResult } from "./types";

// How many recent events to sample when discovering a user's identity (anonymousIds + bridge ids).
const DISCOVER_LIMIT = 200;
const TS_HINT = { _timestamp: 1 };

export type Family = "all" | "client" | "backend";

export interface PageOpts {
  mode: "anon" | "user";
  value: string;
  limit: number;
  offset: number;
  family: Family;
}

/**
 * Build one page of a journey, newest-first, count-paginated (skip/limit).
 * Family filter is applied server-side so pagination is correct per family.
 *
 * Indexed branches only (no collscan):
 *  - client  → { anonymousId: {$in} }                          via anonymousId_1__timestamp_1
 *  - backend → { event: "read_my_permission", userId: {$in} }  via event_1_userId_1__timestamp_1
 */
export async function buildPage(opts: PageOpts): Promise<JourneyResult> {
  const { mode, value, limit, offset, family } = opts;

  let anonymousIds: string[] = [];
  let bridgeIds: string[] = [];

  if (mode === "anon") {
    anonymousIds = [value];
    // Need bridge ids to reach backend events (unless we only want client).
    if (family !== "client") {
      const id = await discoverIdentity({ anonymousId: value }, DISCOVER_LIMIT);
      bridgeIds = id.bridgeIds;
    }
  } else {
    // userId: discover the full identity from recent matching events.
    const id = await discoverIdentity(
      { $or: [{ userId: value }, { "properties.sso_id": value }] },
      DISCOVER_LIMIT,
      TS_HINT,
    );
    anonymousIds = id.anonymousIds;
    bridgeIds = [...new Set([value, ...id.bridgeIds])];
  }

  // Family boundary matches classify(): bracket-labelled events ([gRPC]/[HTTP]/…) carry an
  // anonymousId but are BACKEND; real client events (visit_page/element_click/screen) have no bracket.
  const BRACKET = { $regex: "^\\[" };
  const anonClient: Filter<Document> = { anonymousId: { $in: anonymousIds }, event: { $not: BRACKET } };
  const anonBracket: Filter<Document> = { anonymousId: { $in: anonymousIds }, event: BRACKET };
  const permBackend: Filter<Document> = { event: "read_my_permission", userId: { $in: bridgeIds } };

  let filter: Filter<Document>;
  if (family === "client") filter = anonClient;
  else if (family === "backend") filter = { $or: [anonBracket, permBackend] };
  else filter = { $or: [{ anonymousId: { $in: anonymousIds } }, permBackend] };

  const events = await findEvents(filter, offset, limit);

  return {
    query: { mode, value },
    anonymousIds,
    linkedUserIds: bridgeIds,
    family,
    events, // already _timestamp desc
    totalEvents: events.length,
    hasMore: events.length === limit,
  };
}

// ---- Check journey: did ONE entity complete an ordered sequence of steps? ----

const isBackendKey = (k: string) => k.startsWith("[") || k === "read_my_permission";
const CHECK_LIMIT = 8000;

export interface CheckStep {
  key: string;
  matchedAt: string | null;
}
export interface CheckResult {
  reached: number;
  completed: boolean;
  steps: CheckStep[];
  anonymousIds: string[];
}

async function stepEventsFor(
  match: Filter<Document>,
  stepKeys: string[],
): Promise<Array<{ stepKey: string; ts: number }>> {
  const col = await trackerCollection();
  const rows = await col
    .aggregate(
      [
        { $match: match },
        stepKeyStage(),
        { $match: { stepKey: { $in: stepKeys } } },
        { $project: { stepKey: 1, _timestamp: 1 } },
        { $sort: { _timestamp: 1 } },
        { $limit: CHECK_LIMIT },
      ],
      { maxTimeMS: maxTimeMs() },
    )
    .toArray();
  return rows.map((r) => ({
    stepKey: String(r.stepKey),
    ts: (r._timestamp instanceof Date ? r._timestamp : new Date(0)).getTime(),
  }));
}

/**
 * Check whether a single entity (anon or user) performed `stepKeys` IN ORDER (gaps allowed).
 * Scoped to one entity → uses anonymousId / event+userId indexes, so it can scan all-time cheaply.
 */
export async function checkJourney(
  mode: "anon" | "user",
  value: string,
  stepKeys: string[],
): Promise<CheckResult> {
  let anonymousIds: string[] = [];
  let bridgeIds: string[] = [];
  const hasBackend = stepKeys.some(isBackendKey);

  if (mode === "anon") {
    anonymousIds = [value];
    if (hasBackend) bridgeIds = (await discoverIdentity({ anonymousId: value }, 200)).bridgeIds;
  } else {
    const id = await discoverIdentity(
      { $or: [{ userId: value }, { "properties.sso_id": value }] },
      500,
      { _timestamp: 1 },
    );
    anonymousIds = id.anonymousIds;
    bridgeIds = [...new Set([value, ...id.bridgeIds])];
  }

  const clientSteps = stepKeys.filter((k) => !isBackendKey(k));
  const backendSteps = stepKeys.filter(isBackendKey);
  const events: Array<{ stepKey: string; ts: number }> = [];

  if (clientSteps.length && anonymousIds.length) {
    events.push(...(await stepEventsFor({ anonymousId: { $in: anonymousIds } }, clientSteps)));
  }
  if (backendSteps.length && bridgeIds.length) {
    events.push(
      ...(await stepEventsFor(
        { $and: [{ $or: backendSteps.map(stepMatch) }, { userId: { $in: bridgeIds } }] },
        backendSteps,
      )),
    );
  }
  events.sort((a, b) => a.ts - b.ts);
  const n = stepKeys.length;

  // Forward pass (ascending): how far the entity got — longest ordered prefix.
  let reached = 0;
  for (const e of events) {
    if (reached >= n) break;
    if (e.stepKey === stepKeys[reached]) reached++;
  }

  // Backward pass (descending): timestamps of the MOST RECENT in-order run of the first `reached`
  // steps — so the shown times are the latest occurrences (consistent with the newest-first list).
  const matchedAt: (string | null)[] = stepKeys.map(() => null);
  let expect = reached - 1;
  for (let i = events.length - 1; i >= 0 && expect >= 0; i--) {
    if (events[i].stepKey === stepKeys[expect]) {
      matchedAt[expect] = new Date(events[i].ts).toISOString();
      expect--;
    }
  }

  return {
    reached,
    completed: reached === n,
    steps: stepKeys.map((key, i) => ({ key, matchedAt: matchedAt[i] })),
    anonymousIds,
  };
}
