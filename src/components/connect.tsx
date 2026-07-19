"use client";

import { useState } from "react";

export interface ConnState {
  connected: boolean;
  db?: string;
  collection?: string;
}

export function ConnectPanel({ onConnected }: { onConnected: (s: ConnState) => void }) {
  const [uri, setUri] = useState("");
  const [db, setDb] = useState("jitsu_db");
  const [collection, setCollection] = useState("tracker_v2");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!uri.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/connect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ uri: uri.trim(), db: db.trim(), collection: collection.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      onConnected(data as ConnState);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="wrap">
      <h1>Connect</h1>
      <p className="sub">Paste the Jitsu MongoDB URI (read-only). Kept in server memory only — not saved to disk.</p>

      <form className="connect-form" onSubmit={submit}>
        <div className="field grow">
          <label>MongoDB URI</label>
          <input
            className="uri"
            type="password"
            autoComplete="off"
            placeholder="mongodb://user:pass@host:27017/?authSource=admin"
            value={uri}
            onChange={(e) => setUri(e.target.value)}
          />
        </div>
        <div className="conn-row">
          <div className="field">
            <label>Database</label>
            <input type="text" value={db} onChange={(e) => setDb(e.target.value)} />
          </div>
          <div className="field">
            <label>Collection</label>
            <input type="text" value={collection} onChange={(e) => setCollection(e.target.value)} />
          </div>
          <button type="submit" disabled={loading || !uri.trim()}>
            {loading ? "Connecting…" : "Connect"}
          </button>
        </div>
      </form>

      {error && <div className="error">Error: {error}</div>}
      <p className="sub">Tip: the URI must be reachable from this machine (VPN on).</p>
    </div>
  );
}
