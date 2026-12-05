import { NextResponse, type NextRequest } from "next/server";
import { basicAuthPasses } from "@/lib/basic-auth";

/**
 * Every page, and the server actions posted to them, sits behind one password
 * (see src/lib/basic-auth.ts). The /api routes are excluded because they carry
 * their own bearer check and their callers — the Apps Script and the
 * extension — cannot answer a Basic challenge.
 *
 * Fails closed in production: a deployment without DASHBOARD_PASSWORD serves
 * nothing, rather than serving everything. `next dev` on localhost is left
 * open so local setup stays one step shorter.
 */
export function middleware(req: NextRequest) {
  const password = process.env.DASHBOARD_PASSWORD;

  if (!password) {
    if (process.env.NODE_ENV !== "production") return NextResponse.next();
    return new NextResponse("DASHBOARD_PASSWORD is not set. See SETUP.md.", { status: 503 });
  }

  if (basicAuthPasses(req.headers.get("authorization"), password)) return NextResponse.next();

  return new NextResponse("Authentication required.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Job Tracker", charset="UTF-8"' },
  });
}

export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico).*)"],
};
