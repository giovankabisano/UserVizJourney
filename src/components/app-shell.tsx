"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ConnectPanel, type ConnState } from "./connect";

export function AppShell({ active, children }: { active: "journey" | "funnel"; children: React.ReactNode }) {
  const [conn, setConn] = useState<ConnState | null>(null); // null = checking

  useEffect(() => {
    fetch("/api/connect")
      .then((r) => r.json())
      .then((s: ConnState) => setConn(s))
      .catch(() => setConn({ connected: false }));
  }, []);

  if (conn === null) {
    return (
      <div className="wrap">
        <p className="sub">Checking connection…</p>
      </div>
    );
  }
  if (!conn.connected) return <ConnectPanel onConnected={setConn} />;

  return (
    <div className="wrap">
      <div className="statusbar">
        <span className="dot-ok" /> connected · {conn.db}.{conn.collection}
        <button type="button" className="link" onClick={() => setConn({ connected: false })}>
          change
        </button>
      </div>
      <nav className="tabs">
        <Link href="/" className={active === "journey" ? "on" : ""}>
          Journey
        </Link>
        <Link href="/funnel" className={active === "funnel" ? "on" : ""}>
          Funnel
        </Link>
      </nav>
      {children}
    </div>
  );
}
