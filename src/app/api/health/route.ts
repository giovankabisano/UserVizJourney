import { NextResponse } from "next/server";
import { ping } from "@/lib/jitsu-repo";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const r = await ping();
    return NextResponse.json(r);
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
