import { NextResponse } from "next/server";
import { getReadinessReport } from "@/lib/supabase/health";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const readiness = await getReadinessReport({ signal: request.signal });
  const httpStatus = readiness.status === "unhealthy" ? 503 : 200;

  return NextResponse.json(readiness, {
    status: httpStatus,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
