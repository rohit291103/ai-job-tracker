/**
 * Owner-only access to the dashboard pages (ARCHITECTURE.md ADR-004).
 *
 * The pages had no access control at all: anyone with the deployment URL
 * could read the application list, and once CV comparison stores a CV, a
 * phone number and an address too. HTTP Basic with one password is the
 * proportionate fix for a single-user tool. It needs no session table, no
 * login page and no cookie, and the browser remembers it. Real accounts are
 * §8's problem, when there is more than one user.
 *
 * Runs in middleware, which is the Edge runtime: no node:crypto, so the
 * constant-time comparison is done by hand.
 */

export function basicAuthPasses(header: string | null, password: string): boolean {
  if (!password || !header?.startsWith("Basic ")) return false;

  let decoded: string;
  try {
    const binary = atob(header.slice(6).trim());
    decoded = new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  } catch {
    return false;
  }

  // The username is ignored: there is one user, and asking for a name they
  // have to remember correctly adds a way to fail without adding security.
  const colon = decoded.indexOf(":");
  if (colon < 0) return false;
  return constantTimeEqual(decoded.slice(colon + 1), password);
}

function constantTimeEqual(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
