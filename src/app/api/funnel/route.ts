import { NextResponse, type NextRequest } from "next/server";
import { stepCatalog, buildFunnel } from "@/lib/funnel";

export const dynamic = "force-dynamic";

function dayRange(sp: URLSearchParams): { from: Date; to: Date } | null {
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const from = sp.get("from") ? new Date(sp.get("from")!) : start;
  const to = sp.get("to") ? new Date(sp.get("to")!) : now;
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null;
  return { from, to };
}

function handleErr(e: unknown) {
  const msg = (e as Error).message;
  if (/not connected/i.test(msg)) return NextResponse.json({ error: msg, notConnected: true }, { status: 409 });
  if (/monitor timeout|time limit|timed out/i.test(msg)) {
    return NextResponse.json(
      { error: "Funnel timed out — narrow the time window or use fewer/steadier steps.", detail: msg },
      { status: 504 },
    );
  }
  return NextResponse.json({ error: msg }, { status: 500 });
}

// GET /api/funnel?from&to  → step catalog
export async function GET(req: NextRequest) {
  const range = dayRange(req.nextUrl.searchParams);
  if (!range) return NextResponse.json({ error: "invalid from/to" }, { status: 400 });
  try {
    return NextResponse.json({ candidates: await stepCatalog(range.from, range.to) });
  } catch (e) {
    return handleErr(e);
  }
}

// POST /api/funnel  { steps: string[], from?, to? }  → funnel result
export async function POST(req: NextRequest) {
  let body: { steps?: string[]; from?: string; to?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }
  const steps = (body.steps || []).filter((s) => typeof s === "string" && s);
  if (steps.length < 2) return NextResponse.json({ error: "at least 2 steps required" }, { status: 400 });

  const sp = new URLSearchParams();
  if (body.from) sp.set("from", body.from);
  if (body.to) sp.set("to", body.to);
  const range = dayRange(sp);
  if (!range) return NextResponse.json({ error: "invalid from/to" }, { status: 400 });

  try {
    return NextResponse.json(await buildFunnel(steps, range.from, range.to));
  } catch (e) {
    return handleErr(e);
  }
}
