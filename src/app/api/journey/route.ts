import { NextResponse, type NextRequest } from "next/server";
import { buildPage } from "@/lib/journey";

export const dynamic = "force-dynamic";

const MAX_LIMIT = 500;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const mode = sp.get("mode") === "user" ? "user" : "anon";
  const value = (sp.get("value") ?? sp.get("anonymousId") ?? sp.get("userId") ?? "").trim();
  if (!value) {
    return NextResponse.json(
      { error: `${mode === "user" ? "userId" : "anonymousId"} is required` },
      { status: 400 },
    );
  }

  const limit = Math.min(Math.max(Number(sp.get("limit") || 100), 1), MAX_LIMIT);
  const offset = Math.max(Number(sp.get("offset") || 0), 0);
  const familyParam = sp.get("family");
  const family = familyParam === "client" || familyParam === "backend" ? familyParam : "all";

  try {
    const result = await buildPage({ mode, value, limit, offset, family });
    return NextResponse.json(result);
  } catch (e) {
    const msg = (e as Error).message;
    if (/not connected/i.test(msg)) {
      return NextResponse.json({ error: msg, notConnected: true }, { status: 409 });
    }
    const isTimeout = /monitor timeout|time limit|timed out/i.test(msg);
    if (mode === "user" && isTimeout) {
      return NextResponse.json(
        {
          error:
            "userId lookup timed out — it scans the DB (no index on userId/sso_id). Try a smaller page size, or ask the DB owner to index properties.sso_id and userId.",
          detail: msg,
        },
        { status: 504 },
      );
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
