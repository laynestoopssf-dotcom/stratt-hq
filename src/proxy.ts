import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/types/database";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/env";

const PUBLIC_PREFIXES = ["/login", "/auth"];

/**
 * Fetched by iOS / browsers without a session (Add to Home Screen, icon refresh) or by the AudioWorklet
 * loader, so they must never bounce to /login. Generated icon routes have no file extension.
 */
const PUBLIC_ASSET = /^\/(?:manifest\.webmanifest|favicon\.ico|(?:apple-)?icon(?:\/[\w-]+)?|audio\/[\w.-]+\.js)$/;

export async function proxy(request: NextRequest) {
  if (PUBLIC_ASSET.test(request.nextUrl.pathname)) {
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
        Object.entries(headers ?? {}).forEach(([key, value]) =>
          response.headers.set(key, value),
        );
      },
    },
  });

  // Must run immediately after creating the client so the session is refreshed.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);

  const { pathname } = request.nextUrl;

  // API routes authenticate themselves (webhook signatures, service role).
  if (pathname.startsWith("/api")) {
    return response;
  }

  const isPublic = PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));

  if (!signedIn && !isPublic) {
    return redirectWithCookies(request, response, "/login");
  }

  if (signedIn && pathname === "/login") {
    return redirectWithCookies(request, response, "/");
  }

  return response;
}

function redirectWithCookies(request: NextRequest, source: NextResponse, path: string) {
  const redirect = NextResponse.redirect(new URL(path, request.url));
  source.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
  return redirect;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|icon|apple-icon|audio/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|js|webmanifest)$).*)",
  ],
};
