import { EJSON } from "bson";
import type { Document, Filter, WithId } from "mongodb";
import { trackerCollection, maxTimeMs } from "./mongo";
import type { JourneyEvent } from "./types";

// Full documents are fetched (no projection) so the UI can show every field on expand.
// EJSON relaxed → ObjectId/Date/etc. become readable plain JSON.
function serialize(doc: WithId<Document>): Record<string, unknown> {
  return EJSON.deserialize(EJSON.serialize(doc, { relaxed: true }));
}

// Backend-family regardless of anonymousId: server-side call traces are all bracket-tagged
// (e.g. [gRPC], [HTTP], [External HTTP], [RMQ-Consumer], [RMQ-Publisher]). Real client SDK
// events have no bracket prefix (visit_page, element_click, screen).
const BACKEND_LABEL = /^\[/;

function classify(label: string, anonymousId: unknown): "client" | "backend" {
  if (BACKEND_LABEL.test(label)) return "backend";
  return anonymousId ? "client" : "backend";
}

function toEvent(doc: WithId<Document>): JourneyEvent {
  const event = typeof doc.event === "string" ? doc.event : undefined;
  const type = typeof doc.type === "string" ? doc.type : undefined;
  const ts: Date | undefined = doc._timestamp instanceof Date ? doc._timestamp : undefined;
  const label = event || type || "unknown";
  return {
    _id: String(doc._id),
    label,
    event,
    type,
    anonymousId: doc.anonymousId,
    userId: doc.userId,
    ts: (ts ?? new Date(0)).toISOString(),
    properties: doc.properties,
    context: doc.context,
    requestIp: doc.requestIp,
    family: classify(label, doc.anonymousId),
    raw: serialize(doc),
  };
}

/**
 * Fetch one page of events for a filter, newest-first (_timestamp desc), via skip/limit.
 * `hint` forces the _timestamp index (used backward) for unindexed $or filters — otherwise the
 * multiplanner trials over a large collection blow the time limit.
 */
export async function findEvents(
  filter: Filter<Document>,
  skip: number,
  limit: number,
  hint?: Document,
): Promise<JourneyEvent[]> {
  const col = await trackerCollection();
  const opts: Parameters<typeof col.find>[1] = {
    sort: { _timestamp: -1 },
    skip,
    limit,
    maxTimeMS: maxTimeMs(),
  };
  if (hint) opts.hint = hint;
  const docs = await col.find(filter, opts).toArray();
  return docs.map(toEvent);
}

export interface Identity {
  anonymousIds: string[];
  bridgeIds: string[];
}

/**
 * Discover a user's identity from their most recent matching events (bounded, early-terminating).
 * Collects anonymousIds + bridge ids (userId ObjectId AND numeric SSO in properties.sso_id),
 * so we can then pull the full journey across both id spaces.
 */
export async function discoverIdentity(
  filter: Filter<Document>,
  limit: number,
  hint?: Document,
): Promise<Identity> {
  const col = await trackerCollection();
  const opts: Parameters<typeof col.find>[1] = {
    sort: { _timestamp: -1 },
    limit,
    projection: { anonymousId: 1, userId: 1, "properties.sso_id": 1 },
    maxTimeMS: maxTimeMs(),
  };
  if (hint) opts.hint = hint;
  const docs = await col.find(filter, opts).toArray();
  const anon = new Set<string>();
  const bridge = new Set<string>();
  for (const d of docs) {
    if (typeof d.anonymousId === "string" && d.anonymousId) anon.add(d.anonymousId);
    if (typeof d.userId === "string" && d.userId) bridge.add(d.userId);
    const sso = (d.properties as { sso_id?: unknown } | undefined)?.sso_id;
    if (typeof sso === "string" && sso) bridge.add(sso);
  }
  return { anonymousIds: [...anon], bridgeIds: [...bridge] };
}

/** Ping — quick connectivity/health check. */
export async function ping(): Promise<{ ok: boolean; sample?: string }> {
  const col = await trackerCollection();
  const doc = await col.findOne({}, { projection: { _id: 1 }, maxTimeMS: 5000 });
  return { ok: true, sample: doc ? String(doc._id) : undefined };
}
