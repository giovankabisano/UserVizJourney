import type { Document } from "mongodb";
import { trackerCollection, maxTimeMs } from "./mongo";

// Canonical "step key" for an event — mirrors the timeline label/detail so a step is meaningful:
//  visit_page   → "visit_page|<activity_name>|<fragment>"
//  element_click→ "element_click|<name>"
//  screen       → "screen"
//  everything else (read_my_permission, [gRPC] …) → the raw event value
export function stepKeyStage(): Document {
  return {
    $addFields: {
      stepKey: {
        $switch: {
          branches: [
            {
              case: { $eq: ["$event", "visit_page"] },
              then: {
                $concat: [
                  "visit_page|",
                  { $ifNull: ["$properties.activity_name", ""] },
                  "|",
                  { $ifNull: ["$properties.fragment", ""] },
                ],
              },
            },
            {
              case: { $eq: ["$event", "element_click"] },
              then: { $concat: ["element_click|", { $ifNull: ["$properties.name", ""] }] },
            },
            { case: { $eq: ["$type", "screen"] }, then: "screen" },
          ],
          default: { $ifNull: ["$event", "$type"] },
        },
      },
    },
  };
}

export interface StepCandidate {
  key: string;
  events: number;
  users: number;
}

/**
 * FULL distinct stepKeys in a window (no sampling) with event + unique-user counts.
 * Grouping by stepKey is light (no per-user sort), so one bounded window is cheap — the frontend
 * calls this per time-chunk across a day and unions the results into a cached step catalog.
 */
export async function stepCatalog(from: Date, to: Date): Promise<StepCandidate[]> {
  const col = await trackerCollection();
  const rows = await col
    .aggregate(
      [
        { $match: { _timestamp: { $gte: from, $lte: to } } },
        stepKeyStage(),
        { $group: { _id: "$stepKey", events: { $sum: 1 }, users: { $addToSet: "$anonymousId" } } },
        { $project: { events: 1, users: { $size: "$users" } } },
        { $sort: { users: -1 } },
      ],
      { allowDiskUse: true, maxTimeMS: maxTimeMs() },
    )
    .toArray();
  return rows.map((r) => ({ key: String(r._id), events: r.events as number, users: r.users as number }));
}

export interface FunnelStep {
  key: string;
  users: number; // unique users who reached this step (in order)
  pctOfFirst: number; // vs step 1
  pctOfPrev: number; // vs previous step
  dropoff: number; // users lost from previous step
}

export interface FunnelResult {
  from: string;
  to: string;
  steps: FunnelStep[];
  entered: number; // users at step 1 (denominator)
}

// Exact filter for one step key — narrows the scan to just that step's events (not, e.g., ALL
// visit_page). Empty key parts are omitted (broader) since they came from $ifNull.
export function stepMatch(key: string): Document {
  const p = key.split("|");
  if (p[0] === "visit_page") {
    const m: Document = { event: "visit_page" };
    if (p[1]) m["properties.activity_name"] = p[1];
    if (p[2]) m["properties.fragment"] = p[2];
    return m;
  }
  if (p[0] === "element_click") {
    const m: Document = { event: "element_click" };
    if (p[1]) m["properties.name"] = p[1];
    return m;
  }
  if (key === "screen") return { type: "screen" };
  return { event: key };
}

export async function buildFunnel(stepKeys: string[], from: Date, to: Date): Promise<FunnelResult> {
  const n = stepKeys.length;
  // Scan only the exact step events (dedup identical matchers) — keeps the day-wide query bounded.
  const candidateMatch: Document = {
    _timestamp: { $gte: from, $lte: to },
    $or: stepKeys.map(stepMatch),
  };

  const col = await trackerCollection();
  const rows = await col
    .aggregate(
      [
        { $match: candidateMatch },
        stepKeyStage(),
        { $match: { stepKey: { $in: stepKeys } } },
        { $sort: { anonymousId: 1, _timestamp: 1 } },
        { $group: { _id: "$anonymousId", keys: { $push: "$stepKey" } } },
        {
          // furthest ordered step this user completed (longest in-order subsequence match)
          $addFields: {
            reached: {
              $reduce: {
                input: "$keys",
                initialValue: 0,
                in: {
                  $cond: [
                    {
                      $and: [
                        { $lt: ["$$value", n] },
                        { $eq: ["$$this", { $arrayElemAt: [stepKeys, "$$value"] }] },
                      ],
                    },
                    { $add: ["$$value", 1] },
                    "$$value",
                  ],
                },
              },
            },
          },
        },
        { $group: { _id: "$reached", n: { $sum: 1 } } },
      ],
      { allowDiskUse: true, maxTimeMS: maxTimeMs() },
    )
    .toArray();

  // histogram of reached-count → cumulative per step
  const hist = new Map<number, number>();
  for (const r of rows) hist.set(r._id as number, r.n as number);
  const atLeast = (k: number) => {
    let s = 0;
    for (const [reached, count] of hist) if (reached >= k) s += count;
    return s;
  };

  const entered = atLeast(1);
  const steps: FunnelStep[] = stepKeys.map((key, i) => {
    const users = atLeast(i + 1);
    const prev = i === 0 ? users : atLeast(i);
    return {
      key,
      users,
      pctOfFirst: entered ? users / entered : 0,
      pctOfPrev: prev ? users / prev : 0,
      dropoff: prev - users,
    };
  });

  return { from: from.toISOString(), to: to.toISOString(), steps, entered };
}
