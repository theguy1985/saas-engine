import { NextResponse } from "next/server";
import { getLivenessStatus } from "@/lib/supabase/health";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(getLivenessStatus(), {
    status: 200,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
