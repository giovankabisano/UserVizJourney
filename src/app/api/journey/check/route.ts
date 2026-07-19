import { NextResponse, type NextRequest } from "next/server";
import { checkJourney } from "@/lib/journey";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let body: { mode?: string; value?: string; steps?: string[] };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }
  const mode = body.mode === "user" ? "user" : "anon";
  const value = (body.value || "").trim();
  const steps = (body.steps || []).filter((s) => typeof s === "string" && s);
  if (!value) return NextResponse.json({ error: "value is required" }, { status: 400 });
  if (steps.length < 1) return NextResponse.json({ error: "at least 1 step required" }, { status: 400 });

  try {
    return NextResponse.json(await checkJourney(mode, value, steps));
  } catch (e) {
    const msg = (e as Error).message;
    if (/not connected/i.test(msg)) return NextResponse.json({ error: msg, notConnected: true }, { status: 409 });
    if (/monitor timeout|time limit|timed out/i.test(msg)) {
      return NextResponse.json({ error: "check timed out — try a userId that's recently active, or fewer steps.", detail: msg }, { status: 504 });
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
