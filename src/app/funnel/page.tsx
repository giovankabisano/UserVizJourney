"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell";

interface CatStep {
  key: string;
  events: number;
  users: number;
  family: "client" | "backend";
}
interface CatalogCache {
  builtAt: string;
  day: string;
  steps: CatStep[];
}
interface FunnelStep {
  key: string;
  users: number;
  pctOfFirst: number;
  pctOfPrev: number;
  dropoff: number;
}
interface FunnelResult {
  steps: FunnelStep[];
  entered: number;
}

const LS_KEY = "funnel_catalog_v1";
const CHUNK_HOURS = 1; // scan the day in 1-hour chunks (bounded per request)

function todayStr(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}
function familyOf(key: string): "client" | "backend" {
  return key.startsWith("[") || key === "read_my_permission" ? "backend" : "client";
}
function labelFor(key: string): string {
  const p = key.split("|");
  if (p[0] === "visit_page") return `page · ${p[1] || "?"}${p[2] ? " › " + p[2] : ""}`;
  if (p[0] === "element_click") return `click · ${p[1] || "?"}`;
  return key;
}
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

export default function FunnelPage() {
  // ---- cached catalog ----
  const [catalog, setCatalog] = useState<CatalogCache | null>(null);
  const [scanDay, setScanDay] = useState(todayStr());
  const [renewing, setRenewing] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number } | null>(null);
  const [catFilter, setCatFilter] = useState<"all" | "client" | "backend">("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"name" | "users">("name");

  // ---- funnel run ----
  const [fromLocal, setFromLocal] = useState(`${todayStr()}T00:00`);
  const [hours, setHours] = useState(3);
  const [steps, setSteps] = useState<string[]>([]);
  const [result, setResult] = useState<FunnelResult | null>(null);
  const [loadingRun, setLoadingRun] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (raw) setCatalog(JSON.parse(raw) as CatalogCache);
    } catch {
      /* ignore */
    }
  }, []);

  // Re-scan the full day in chunks, union distinct steps, cache to localStorage.
  async function renewSteps() {
    setRenewing(true);
    setError(null);
    const total = Math.ceil(24 / CHUNK_HOURS);
    setProgress({ done: 0, total, failed: 0 });
    const merged = new Map<string, CatStep>();
    let failed = 0;

    for (let i = 0; i < total; i++) {
      const from = new Date(`${scanDay}T00:00:00`);
      from.setHours(i * CHUNK_HOURS);
      const to = new Date(from.getTime() + CHUNK_HOURS * 3600_000);
      try {
        const res = await fetch(`/api/funnel?from=${from.toISOString()}&to=${to.toISOString()}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        for (const c of data.candidates as { key: string; events: number; users: number }[]) {
          const prev = merged.get(c.key);
          if (prev) {
            prev.events += c.events;
            prev.users = Math.max(prev.users, c.users); // per-hour unique → daily lower bound
          } else {
            merged.set(c.key, { key: c.key, events: c.events, users: c.users, family: familyOf(c.key) });
          }
        }
      } catch {
        failed++;
      }
      setProgress({ done: i + 1, total, failed });
      // update catalog progressively so steps appear as chunks complete
      const partial = [...merged.values()].sort((a, b) => b.users - a.users);
      setCatalog({ builtAt: new Date().toISOString(), day: scanDay, steps: partial });
    }

    const list = [...merged.values()].sort((a, b) => b.users - a.users);
    const cache: CatalogCache = { builtAt: new Date().toISOString(), day: scanDay, steps: list };
    setCatalog(cache);
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(cache));
    } catch {
      /* quota */
    }
    setRenewing(false);
  }

  async function runFunnel() {
    if (steps.length < 2) return;
    setLoadingRun(true);
    setError(null);
    setResult(null);
    try {
      const from = new Date(fromLocal);
      const to = new Date(from.getTime() + hours * 3600_000);
      const res = await fetch("/api/funnel", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ steps, from: from.toISOString(), to: to.toISOString() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setResult(data as FunnelResult);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingRun(false);
    }
  }

  const addStep = (k: string) => setSteps((s) => (s.includes(k) ? s : [...s, k]));
  const removeStep = (i: number) => setSteps((s) => s.filter((_, j) => j !== i));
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
  const visible = (catalog?.steps || [])
    .filter(
      (c) =>
        (catFilter === "all" || c.family === catFilter) &&
        (!search || labelFor(c.key).toLowerCase().includes(search.toLowerCase()) || c.key.toLowerCase().includes(search.toLowerCase())),
    )
    .sort(bySort);
  const grouped = catFilter === "all";
  const clientList = grouped ? visible.filter((c) => c.family === "client") : [];
  const backendList = grouped ? visible.filter((c) => c.family === "backend") : [];

  const catRow = (c: CatStep) => (
    <button
      type="button"
      className="cat-row"
      key={c.key}
      onClick={() => addStep(c.key)}
      disabled={steps.includes(c.key)}
      title={c.key}
    >
      <span className={`badge ${c.family}`}>{c.family === "client" ? "C" : "B"}</span>
      <span className="step-label">{labelFor(c.key)}</span>
      <span className="cat-count">{c.users}u</span>
    </button>
  );

  return (
    <AppShell active="funnel">
      <h1>Funnel Analysis</h1>
      <p className="sub">
        Unique anonymousIds completing your steps <b>in order</b> · conversion & drop-off
      </p>

      {/* ---- step catalog (cached) ---- */}
      <div className="panel">
        <div className="panel-h" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span>Step catalog</span>
          {catalog ? (
            <span className="muted small">
              {catalog.steps.length} steps · day {catalog.day} · built {new Date(catalog.builtAt).toLocaleString()}
            </span>
          ) : (
            <span className="muted small">not built yet</span>
          )}
          <span style={{ flex: 1 }} />
          <input type="date" value={scanDay} onChange={(e) => setScanDay(e.target.value)} />
          <button type="button" onClick={renewSteps} disabled={renewing}>
            {renewing ? `Scanning ${progress?.done}/${progress?.total}…` : "Renew steps"}
          </button>
        </div>
        {progress && renewing && (
          <div className="muted small">
            chunk {progress.done}/{progress.total}
            {progress.failed ? ` · ${progress.failed} failed (busy hour)` : ""}
          </div>
        )}
        {!catalog && !renewing && (
          <div className="muted small">Pick a day and click “Renew steps” to scan the full day (cached in your browser).</div>
        )}
      </div>

      {error && <div className="error">Error: {error}</div>}

      <div className="funnel-grid">
        {/* selected steps */}
        <div className="panel">
          <div className="panel-h">Funnel steps ({steps.length})</div>
          {steps.length === 0 && <div className="muted small">Pick steps from the catalog →</div>}
          {steps.map((k, i) => (
            <div className="step-row" key={k}>
              <span className="idx">{i + 1}</span>
              <span className={`badge ${familyOf(k)}`}>{familyOf(k)}</span>
              <span className="step-label">{labelFor(k)}</span>
              <span className="step-ctl">
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0}>↑</button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === steps.length - 1}>↓</button>
                <button type="button" onClick={() => removeStep(i)}>✕</button>
              </span>
            </div>
          ))}
          <div className="run-row">
            <div className="field">
              <label>From</label>
              <input type="datetime-local" value={fromLocal} onChange={(e) => setFromLocal(e.target.value)} />
            </div>
            <div className="field">
              <label>Window (h)</label>
              <input
                type="number"
                min={1}
                max={24}
                className="pagesize"
                value={hours}
                onChange={(e) => setHours(Math.min(Math.max(Number(e.target.value) || 1, 1), 24))}
              />
            </div>
            <button type="button" onClick={runFunnel} disabled={loadingRun || steps.length < 2}>
              {loadingRun ? "Running…" : "Run funnel"}
            </button>
          </div>
          <p className="muted small">Keep the run window small (≈1–3h) — ordered funnels can’t be paginated.</p>
        </div>

        {/* catalog picker */}
        <div className="panel">
          <div className="panel-h" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <div className="segmented">
              <button type="button" className={catFilter === "all" ? "on" : ""} onClick={() => setCatFilter("all")}>All</button>
              <button type="button" className={catFilter === "client" ? "on" : ""} onClick={() => setCatFilter("client")}>Client</button>
              <button type="button" className={catFilter === "backend" ? "on" : ""} onClick={() => setCatFilter("backend")}>Backend</button>
            </div>
            <div className="segmented">
              <button type="button" className={sort === "name" ? "on" : ""} onClick={() => setSort("name")}>A–Z</button>
              <button type="button" className={sort === "users" ? "on" : ""} onClick={() => setSort("users")}>Most</button>
            </div>
            <input
              type="text"
              placeholder="filter…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: 1, minWidth: 100 }}
            />
          </div>
          <div className="cat-scroll">
            {grouped ? (
              <>
                {clientList.length > 0 && <div className="cat-group">Client ({clientList.length})</div>}
                {clientList.map(catRow)}
                {backendList.length > 0 && <div className="cat-group">Backend ({backendList.length})</div>}
                {backendList.map(catRow)}
              </>
            ) : (
              visible.map(catRow)
            )}
            {catalog && visible.length === 0 && <div className="muted small">no steps match.</div>}
          </div>
        </div>
      </div>

      {/* result */}
      {result && (
        <div className="panel funnel-result">
          <div className="panel-h">Result · {result.entered} entered step 1</div>
          {result.steps.map((s, i) => (
            <div className="fstep" key={s.key}>
              <div className="fstep-top">
                <span className="idx">{i + 1}</span>
                <span className="step-label">{labelFor(s.key)}</span>
                <span className="fstep-users">{s.users}</span>
                <span className="fstep-pct">{pct(s.pctOfFirst)}</span>
              </div>
              <div className="bar-track">
                <div className="bar-fill" style={{ width: `${Math.max(s.pctOfFirst * 100, 0.5)}%` }} />
              </div>
              {i > 0 && (
                <div className="fstep-sub muted small">
                  {pct(s.pctOfPrev)} of previous · {s.dropoff > 0 ? `−${s.dropoff} dropped` : "no drop"}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </AppShell>
  );
}
