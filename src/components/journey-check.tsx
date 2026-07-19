"use client";

import { useEffect, useState } from "react";

interface CatStep {
  key: string;
  events: number;
  users: number;
  family: "client" | "backend";
}
interface CheckStep {
  key: string;
  matchedAt: string | null;
}
interface CheckResult {
  reached: number;
  completed: boolean;
  steps: CheckStep[];
  anonymousIds: string[];
}

const LS_KEY = "funnel_catalog_v1";

function labelFor(key: string): string {
  const p = key.split("|");
  if (p[0] === "visit_page") return `page · ${p[1] || "?"}${p[2] ? " › " + p[2] : ""}`;
  if (p[0] === "element_click") return `click · ${p[1] || "?"}`;
  return key;
}
const familyOf = (k: string): "client" | "backend" => (k.startsWith("[") || k === "read_my_permission" ? "backend" : "client");
const fmt = (iso: string) => new Date(iso).toLocaleString("en-GB", { hour12: false });

export function JourneyCheck({ mode, value }: { mode: "anon" | "user"; value: string }) {
  const [open, setOpen] = useState(false);
  const [catalog, setCatalog] = useState<CatStep[]>([]);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"name" | "users">("name");
  const [steps, setSteps] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) setCatalog((JSON.parse(raw).steps || []) as CatStep[]);
    } catch {
      /* ignore */
    }
  }, []);

  async function run() {
    if (!value.trim() || steps.length < 1) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/journey/check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, value: value.trim(), steps }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setResult(data as CheckResult);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  const add = (k: string) => setSteps((s) => (s.includes(k) ? s : [...s, k]));
  const remove = (i: number) => setSteps((s) => s.filter((_, j) => j !== i));
  const move = (i: number, d: number) =>
    setSteps((s) => {
      const j = i + d;
      if (j < 0 || j >= s.length) return s;
      const c = [...s];
      [c[i], c[j]] = [c[j], c[i]];
      return c;
    });

  const bySort = (a: CatStep, b: CatStep) =>
    sort === "users" ? b.users - a.users : labelFor(a.key).localeCompare(labelFor(b.key));
  const visible = catalog.filter(
    (c) => !search || labelFor(c.key).toLowerCase().includes(search.toLowerCase()) || c.key.toLowerCase().includes(search.toLowerCase()),
  );
  const clientList = visible.filter((c) => c.family === "client").sort(bySort);
  const backendList = visible.filter((c) => c.family === "backend").sort(bySort);

  const catRow = (c: CatStep) => (
    <button type="button" className="cat-row" key={c.key} onClick={() => add(c.key)} disabled={steps.includes(c.key)} title={c.key}>
      <span className={`badge ${c.family}`}>{c.family === "client" ? "C" : "B"}</span>
      <span className="step-label">{labelFor(c.key)}</span>
      <span className="cat-count">{c.users}u</span>
    </button>
  );

  return (
    <div className="panel check-panel">
      <div className="panel-h check-head" onClick={() => setOpen((o) => !o)}>
        <span className="caret">{open ? "▾" : "▸"}</span> Check journey — did this {mode === "user" ? "user" : "device"} do a sequence?
      </div>
      {open && (
        <>
          {catalog.length === 0 && (
            <div className="muted small">
              No step catalog yet — go to the <b>Funnel</b> tab and click <b>Renew steps</b> first (it caches steps here).
            </div>
          )}
          {catalog.length > 0 && (
            <div className="funnel-grid">
              <div>
                <div className="panel-h">Sequence to check ({steps.length})</div>
                {steps.length === 0 && <div className="muted small">Pick ordered steps from the right →</div>}
                {steps.map((k, i) => (
                  <div className="step-row" key={k}>
                    <span className="idx">{i + 1}</span>
                    <span className={`badge ${familyOf(k)}`}>{familyOf(k) === "client" ? "C" : "B"}</span>
                    <span className="step-label">{labelFor(k)}</span>
                    <span className="step-ctl">
                      <button type="button" onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
                      <button type="button" onClick={() => move(i, 1)} disabled={i === steps.length - 1}>↓</button>
                      <button type="button" onClick={() => remove(i)}>✕</button>
                    </span>
                  </div>
                ))}
                <div className="run-row">
                  <button type="button" onClick={run} disabled={loading || !value.trim() || steps.length < 1}>
                    {loading ? "Checking…" : "Check"}
                  </button>
                  {!value.trim() && <span className="muted small">enter an id above first</span>}
                </div>
              </div>
              <div>
                <div className="panel-h" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <input type="text" placeholder="filter steps…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ flex: 1 }} />
                  <div className="segmented">
                    <button type="button" className={sort === "name" ? "on" : ""} onClick={() => setSort("name")}>A–Z</button>
                    <button type="button" className={sort === "users" ? "on" : ""} onClick={() => setSort("users")}>Most</button>
                  </div>
                </div>
                <div className="cat-scroll">
                  {clientList.length > 0 && <div className="cat-group">Client ({clientList.length})</div>}
                  {clientList.map(catRow)}
                  {backendList.length > 0 && <div className="cat-group">Backend ({backendList.length})</div>}
                  {backendList.map(catRow)}
                </div>
              </div>
            </div>
          )}

          {error && <div className="error">Error: {error}</div>}

          {result && (
            <div className={`check-result ${result.completed ? "ok" : "no"}`}>
              <div className="check-verdict">
                {result.completed ? "✅ Completed the full sequence" : `❌ Not completed — reached ${result.reached}/${result.steps.length} steps`}
                {mode === "user" && result.anonymousIds.length > 0 && (
                  <span className="muted small"> · {result.anonymousIds.length} device(s)</span>
                )}
              </div>
              {result.steps.map((s, i) => (
                <div className="check-step" key={s.key}>
                  <span className={`check-mark ${s.matchedAt ? "yes" : "no"}`}>{s.matchedAt ? "✓" : "✗"}</span>
                  <span className="idx">{i + 1}</span>
                  <span className="step-label">{labelFor(s.key)}</span>
                  <span className="muted small">{s.matchedAt ? fmt(s.matchedAt) : "—"}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
