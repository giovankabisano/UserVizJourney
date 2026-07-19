import { NextResponse, type NextRequest } from "next/server";
import { connect, status, statusOrEnv } from "@/lib/mongo";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await statusOrEnv());
}

export async function POST(req: NextRequest) {
  let body: { uri?: string; db?: string; collection?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }
  const uri = body.uri?.trim();
  const db = (body.db || "jitsu_db").trim();
  const collection = (body.collection || "tracker_v2").trim();
  if (!uri) return NextResponse.json({ error: "uri is required" }, { status: 400 });

  try {
    await connect(uri, db, collection);
    return NextResponse.json(status());
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
