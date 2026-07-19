"use client";

import { useState } from "react";
import type { JourneyEvent, JourneyResult } from "@/lib/types";

function hhmmss(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString("en-GB", { hour12: false });
}

/** Human one-liner per event, tuned to observed event types. */
function detail(e: JourneyEvent): React.ReactNode {
  const p = e.properties || {};
  switch (e.label) {
    case "visit_page":
      return (
        <>
          <b>{p.activity_name || "?"}</b>
          {p.fragment ? <> › {p.fragment}</> : null}
        </>
      );
    case "element_click":
      return (
        <>
          tap <b>{p.name || "?"}</b>
          {p.user_name ? <> · {p.user_name}</> : null}
        </>
      );
    case "screen":
      return <>screen view · {e.context?.app?.name || "?"}</>;
    case "read_my_permission":
      return (
        <>
          <b>{p.product_code || p.client_id || "?"}</b>
          {p.permissions?.length ? <> · {p.permissions.length} perm(s): {p.permissions[0]}</> : null}
        </>
      );
    default: {
      const bits = [p.product_code, p.activity_name].filter(Boolean);
      return bits.length ? <>{bits.join(" · ")}</> : <>{e.type || ""}</>;
    }
  }
}

function span(r: JourneyResult): string {
  if (!r.events.length) return "—";
  const times = r.events.map((e) => new Date(e.ts).getTime());
  const s = Math.round((Math.max(...times) - Math.min(...times)) / 1000); // order-independent
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function Tiles({ r }: { r: JourneyResult }) {
  const clientCount = r.events.filter((e) => e.family === "client").length;
  const backendCount = r.totalEvents - clientCount;
  return (
    <div className="tiles">
      <div className="tile">
        <div className="k">Events</div>
        <div className="v">{r.totalEvents}{r.hasMore ? <small> +more</small> : null}</div>
      </div>
      <div className="tile">
        <div className="k">Time span</div>
        <div className="v">{span(r)}</div>
      </div>
      <div className="tile">
        <div className="k">Client / Backend</div>
        <div className="v">{clientCount}<small> / {backendCount}</small></div>
      </div>
      <div className="tile">
        <div className="k">Linked userIds</div>
        <div className="v">{r.linkedUserIds.length}</div>
      </div>
    </div>
  );
}

export function LinkedIds({ ids }: { ids: string[] }) {
  if (!ids.length) return null;
  return (
    <div className="chips">
      {ids.map((id) => (
        <span className="chip" key={id}>userId: {id}</span>
      ))}
    </div>
  );
}

export function AnonIds({ ids }: { ids: string[] }) {
  if (!ids.length) return null;
  return (
    <div className="chips">
      <span className="chip-label">{ids.length} anonymousId(s) merged:</span>
      {ids.map((id) => (
        <span className="chip anon-chip" key={id}>{id}</span>
      ))}
    </div>
  );
}

interface Group {
  head: JourneyEvent;
  events: JourneyEvent[];
}

// Collapse consecutive identical events (same label + family + same detail line) into one row.
function groupConsecutive(events: JourneyEvent[]): Group[] {
  const out: Group[] = [];
  for (const e of events) {
    const prev = out[out.length - 1];
    if (prev && prev.head.family === e.family && prev.head.label === e.label && sameDetail(prev.head, e)) {
      prev.events.push(e);
    } else {
      out.push({ head: e, events: [e] });
    }
  }
  return out;
}

// Two events collapse only if their rendered detail matches (so distinct pages/perms stay separate).
function sameDetail(a: JourneyEvent, b: JourneyEvent): boolean {
  const pa = a.properties || {};
  const pb = b.properties || {};
  switch (a.label) {
    case "visit_page":
      return pa.activity_name === pb.activity_name && pa.fragment === pb.fragment;
    case "element_click":
      return pa.name === pb.name;
    case "read_my_permission":
      return pa.permissions?.[0] === pb.permissions?.[0];
    default:
      return true; // gRPC / external / screen — collapse by label alone
  }
}

export function Timeline({ r }: { r: JourneyResult }) {
  const [open, setOpen] = useState<Set<number>>(new Set());
  if (!r.totalEvents) {
    return <div className="empty">No events for this anonymousId in the selected window.</div>;
  }
  const groups = groupConsecutive(r.events);
  const toggle = (i: number) =>
    setOpen((prev) => {
      const next = new Set(prev);
      next.has(i) ? next.delete(i) : next.add(i);
      return next;
    });

  return (
    <div className="session">
      <div className="timeline">
        {groups.map((g, i) => {
          const count = g.events.length;
          const start = g.events[0].ts;
          const end = g.events[count - 1].ts;
          const grouped = count > 1;
          const isOpen = open.has(i);
          return (
            <div className={`evt ${g.head.family}`} key={`${g.head._id}-${i}`}>
              <div
                className="row1 clickable"
                onClick={() => toggle(i)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && toggle(i)}
              >
                <span className="caret">{isOpen ? "▾" : "▸"}</span>
                <span className="name">{g.head.label}</span>
                {grouped ? <span className="count">×{count}</span> : null}
                <span className={`badge ${g.head.family}`}>{g.head.family}</span>
                <span className="time">
                  {hhmmss(start)}
                  {grouped && end !== start ? `–${hhmmss(end)}` : ""}
                </span>
              </div>
              <div className="detail">{detail(g.head)}</div>
              {isOpen ? (
                <div className="members">
                  {g.events.map((e, j) => (
                    <div className="member-doc" key={e._id}>
                      {grouped ? (
                        <div className="member-head">
                          #{j + 1} · {hhmmss(e.ts)}
                        </div>
                      ) : null}
                      <pre className="doc">{JSON.stringify(e.raw, null, 2)}</pre>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
