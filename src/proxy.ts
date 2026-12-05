import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { devBypassEnabled, isAllowedLogin } from "@/lib/admin/allowlist";
import { negotiate } from "@/lib/agent/negotiate";
import { classifyPath, markdownRoute } from "@/lib/agent/routes";

// Server-side gate for the admin console and admin API. Every server action and route
// handler also checks the session itself (see src/lib/admin/session.ts).
const adminGate = auth((req) => {
  const { pathname } = req.nextUrl;
  if (pathname === "/admin/signin") return NextResponse.next();
  if (devBypassEnabled()) return NextResponse.next();

  const ok = isAllowedLogin(req.auth?.login);
  if (ok) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/admin/signin", req.nextUrl.origin));
});

const isAdminPath = (p: string) => p === "/admin" || p.startsWith("/admin/") || p === "/api/admin" || p.startsWith("/api/admin/");

/**
 * Markdown content negotiation. The matcher below only runs this for requests whose Accept header
 * names text/markdown, so browsers never reach it. A client that prefers Markdown gets the page's
 * Markdown view, or a Markdown 404 for an address with no page; everything else is untouched.
 */
function markdownNegotiation(req: NextRequest): Response {
  const { pathname } = req.nextUrl;
  const choice = negotiate(req.headers.get("accept"));
  const kind = classifyPath(pathname);
  if (kind === "html") return NextResponse.next();
  if (choice === "html") return NextResponse.next();
  if (choice === "none") {
    return new Response("406 Not Acceptable. This address is available as text/html or text/markdown.\n", {
      status: 406,
      headers: { "Content-Type": "text/plain; charset=utf-8", Vary: "Accept" },
    });
  }
  return NextResponse.rewrite(new URL(markdownRoute(pathname) + req.nextUrl.search, req.url));
}

export default function proxy(req: NextRequest, ev: NextFetchEvent) {
  if (isAdminPath(req.nextUrl.pathname)) return (adminGate as unknown as (r: NextRequest, e: NextFetchEvent) => Response | Promise<Response>)(req, ev);
  return markdownNegotiation(req);
}

export const config = {
  matcher: [
    "/admin/:path*",
    "/api/admin/:path*",
    {
      source: "/((?!_next/|api/|admin).*)",
      has: [{ type: "header", key: "accept", value: ".*text/markdown.*" }],
    },
  ],
};
