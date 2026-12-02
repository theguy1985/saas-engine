import { NextResponse, type NextRequest } from "next/server";
import { organizationSlugSchema } from "@/lib/organizations/schemas";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const rawSlug = request.nextUrl.searchParams.get("slug") ?? "";
  const parsed = organizationSlugSchema.safeParse(rawSlug);
  if (!parsed.success) {
    return NextResponse.json(
      { valid: false, available: false },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { valid: true, available: false, reason: "not_configured" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) {
    return NextResponse.json(
      { error: "Authentication required" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { data, error } = await supabase.rpc("is_organization_slug_available", {
    candidate_slug: parsed.data,
  });

  if (error) {
    return NextResponse.json(
      { valid: true, available: false },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    { valid: true, available: Boolean(data) },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}
