"use client";

import { useState } from "react";
import type { JourneyEvent, JourneyResult } from "@/lib/types";
import { Tiles, LinkedIds, AnonIds, Timeline } from "@/components/timeline";
import { AppShell } from "@/components/app-shell";
import { JourneyCheck } from "@/components/journey-check";

type Mode = "anon" | "user";
type Family = "all" | "client" | "backend";

const DEFAULT_PAGE = 100;

/** Merge a freshly-fetched page into the accumulated journey (dedupe events, union ids, keep desc). */
function mergePage(acc: JourneyResult | null, page: JourneyResult): JourneyResult {
  if (!acc) return page;
  const byId = new Map<string, JourneyEvent>();
  for (const e of acc.events) byId.set(e._id, e);
  for (const e of page.events) byId.set(e._id, e);
  const events = [...byId.values()].sort(
    (a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime(), // desc
  );
  const uniq = (a: string[], b: string[]) => [...new Set([...a, ...b])];
  return {
    ...acc,
    anonymousIds: uniq(acc.anonymousIds, page.anonymousIds),
    linkedUserIds: uniq(acc.linkedUserIds, page.linkedUserIds),
    events,
    totalEvents: events.length,
    hasMore: page.hasMore,
  };
}

export default function Page() {
  const [mode, setMode] = useState<Mode>("anon");
  const [value, setValue] = useState("");
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE);
  const [show, setShow] = useState<Family>("all"); // client-side hide/show only
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<JourneyResult | null>(null);
  const [offset, setOffset] = useState(0);

  // Always fetch both families; the Show toggle hides/shows client-side (no refetch).
  async function fetchPage(off: number): Promise<JourneyResult> {
    const qs = new URLSearchParams({
      mode,
      value: value.trim(),
      limit: String(pageSize),
      offset: String(off),
      family: "all",
    });
    const res = await fetch(`/api/journey?${qs}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data as JourneyResult;
  }

  async function run() {
    if (!value.trim()) return;
    setLoading(true);
    setError(null);
    setResult(null);
    setOffset(0);
    try {
      const page = await fetchPage(0);
      setResult(page);
      setOffset(pageSize);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  async function loadMore() {
    if (!result?.hasMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await fetchPage(offset);
      setResult((acc) => mergePage(acc, page));
      setOffset((o) => o + pageSize);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }

  const isUser = mode === "user";

  return (
    <AppShell active="journey">
      <h1>User Journey</h1>
      <p className="sub">Stitched from jitsu_db.tracker_v2 · newest first · consecutive duplicates grouped</p>

      <form
        className="controls"
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <div className="field">
          <label>Lookup by</label>
          <div className="segmented">
            <button type="button" className={!isUser ? "on" : ""} onClick={() => setMode("anon")}>
              anonymousId
            </button>
            <button type="button" className={isUser ? "on" : ""} onClick={() => setMode("user")}>
              userId
            </button>
          </div>
        </div>
        <div className="field">
          <label>{isUser ? "userId (ObjectId or SSO)" : "anonymousId"}</label>
          <input
            className="anon"
            type="text"
            placeholder={
              isUser ? "90000000  or  aaaaaaaaaaaaaaaaaaaaaaaa" : "11111111-1111-1111-1111-111111111111"
            }
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </div>
        <div className="field">
          <label>Per page</label>
          <input
            type="number"
            min={1}
            max={500}
            step={1}
            className="pagesize"
            value={pageSize}
            onChange={(e) => setPageSize(Math.min(Math.max(Number(e.target.value) || 1, 1), 500))}
          />
        </div>
        <button type="submit" disabled={loading || !value.trim()}>
          {loading ? "Loading…" : "Build journey"}
        </button>
      </form>

      {isUser && (
        <p className="sub">userId is unindexed — sampled from recent activity; increase page size to see further back.</p>
      )}

      <JourneyCheck mode={mode} value={value} />

      {error && <div className="error">Error: {error}</div>}

      {result && (
        <>
          <Tiles r={result} />
          {result.query.mode === "user" && <AnonIds ids={result.anonymousIds} />}
          <LinkedIds ids={result.linkedUserIds} />

          {(() => {
            const shown =
              show === "all" ? result.events : result.events.filter((e) => e.family === show);
            const view = { ...result, events: shown, totalEvents: shown.length };
            return (
              <>
                <div className="toolbar">
                  <div className="segmented">
                    <button type="button" className={show === "all" ? "on" : ""} onClick={() => setShow("all")}>
                      All
                    </button>
                    <button type="button" className={show === "client" ? "on" : ""} onClick={() => setShow("client")}>
                      Client
                    </button>
                    <button type="button" className={show === "backend" ? "on" : ""} onClick={() => setShow("backend")}>
                      Backend
                    </button>
                  </div>
                  <span className="covered">
                    {show === "all"
                      ? `${result.totalEvents} loaded`
                      : `showing ${shown.length} of ${result.totalEvents}`}
                  </span>
                </div>
                <Timeline r={view} />
              </>
            );
          })()}

          <div className="loadmore">
            {result.hasMore ? (
              <>
                <span className="covered">{result.totalEvents} loaded</span>
                <button type="button" onClick={loadMore} disabled={loadingMore}>
                  {loadingMore ? "Loading…" : `Load ${pageSize} more`}
                </button>
              </>
            ) : (
              <span className="covered">all {result.totalEvents} events loaded</span>
            )}
          </div>
        </>
      )}

      {!result && !error && !loading && (
        <div className="empty">
          {isUser
            ? "Enter a userId — its anonymousIds are merged into one journey, newest first."
            : "Enter an anonymousId to build the journey, newest first."}
        </div>
      )}
    </AppShell>
  );
}
