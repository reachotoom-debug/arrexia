import { NextResponse } from "next/server";
import { supabaseRouteHandler } from "@/lib/supabase/route-handler";
import { resolvePostLoginDestination } from "@/lib/auth/resolvePostLoginDestination";

function jsonResponse(
  body: { ok: true; redirectTo: string } | { ok: false; error: string },
  status: number,
  cookieSource?: NextResponse
) {
  const response = NextResponse.json(body, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
  if (cookieSource) {
    cookieSource.cookies.getAll().forEach(({ name, value, ...options }) => {
      response.cookies.set(name, value, options);
    });
  }
  return response;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { email?: string; password?: string; next?: string };
    const email = body.email?.trim();
    const password = body.password;
    const next = body.next;

    if (!email || !password) {
      return jsonResponse({ ok: false, error: "Email and password are required" }, 400);
    }

    const response = NextResponse.json({ ok: true }, { status: 200 });
    const supabase = await supabaseRouteHandler(response);

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      return jsonResponse({ ok: false, error: error.message || "Failed to sign in" }, 401);
    }

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return jsonResponse({ ok: false, error: "Signed in, but no user found" }, 401);
    }

    const destination = await resolvePostLoginDestination(user.id, next, {});
    
    if ("error" in destination) {
      return jsonResponse({ ok: false, error: destination.error }, 401);
    }
    
    return jsonResponse({ ok: true, redirectTo: destination.path }, 200, response);

  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to sign in";
    return jsonResponse({ ok: false, error: message }, 500);
  }
}
