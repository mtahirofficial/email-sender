import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { hasSupabaseSession } from "@/lib/supabase/session-cookie";
import { SITE_URL } from "@/lib/site";

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === "/" && request.headers.get("accept")?.includes("text/markdown")) {
    const response = NextResponse.rewrite(new URL("/agent-markdown", request.url));
    response.headers.set("Link", `<${SITE_URL}/llms.txt>; rel="describedby", <${SITE_URL}/agent-markdown>; rel="alternate"; type="text/markdown"`);
    return response;
  }
  // Nothing to refresh without a session, so skip the Supabase round trip.
  const response = !hasSupabaseSession(request.cookies.getAll())
    ? NextResponse.next()
    : await updateSession(request);
  if (request.nextUrl.pathname === "/") {
    response.headers.set("Link", `<${SITE_URL}/llms.txt>; rel="describedby", <${SITE_URL}/agent-markdown>; rel="alternate"; type="text/markdown"`);
  }
  return response;
}

export const config = {
  matcher: [
    // Public tracking pixels and metadata files never need session handling.
    "/((?!_next/static|_next/image|favicon.ico|email-test/track|robots.txt|sitemap.xml|manifest.webmanifest|icon.svg|opengraph-image|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
