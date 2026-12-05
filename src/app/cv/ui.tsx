import Link from "next/link";

/** Shared layout for the CV pages. Same visual language as /insights. */

export const page: React.CSSProperties = { maxWidth: 900, margin: "0 auto", padding: "40px 16px 80px" };
export const h1: React.CSSProperties = { fontSize: 20, margin: "0 0 6px", letterSpacing: "-0.01em" };
export const muted: React.CSSProperties = { color: "var(--muted)" };
/** Present for screen readers, absent on screen. */
export const visuallyHidden: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
};
export const cell: React.CSSProperties = {
  padding: "9px 10px",
  borderBottom: "1px solid var(--line)",
  verticalAlign: "top",
};

export function CvNav({ here }: { here: "versions" | "compare" | "gap" }) {
  const item = (key: typeof here, href: string, label: string) =>
    key === here ? (
      <span aria-current="page" style={{ color: "var(--ink)" }}>
        {label}
      </span>
    ) : (
      <Link href={href}>{label}</Link>
    );
  return (
    <nav style={{ marginBottom: 20, fontSize: 13, display: "flex", gap: 14, flexWrap: "wrap" }}>
      <Link href="/">← Applications</Link>
      {item("versions", "/cv", "CV versions")}
      {item("gap", "/cv/gap", "Check against a posting")}
    </nav>
  );
}

export function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <section style={{ marginBottom: 36 }}>
      <h2 style={{ fontSize: 15, margin: "0 0 4px", fontWeight: 600 }}>{title}</h2>
      {note && (
        <p style={{ ...muted, margin: "0 0 14px", maxWidth: 640, fontSize: 13 }}>{note}</p>
      )}
      {children}
    </section>
  );
}

export function Banner({ tone, children }: { tone: "ok" | "warn"; children: React.ReactNode }) {
  return (
    <div
      role="status"
      style={{
        border: "1px solid var(--line)",
        borderLeft: `3px solid ${tone === "ok" ? "var(--add-ink)" : "var(--warn-ink)"}`,
        background: "var(--panel)",
        borderRadius: 6,
        padding: "10px 12px",
        margin: "0 0 24px",
      }}
    >
      {children}
    </div>
  );
}

export function NoUser() {
  return (
    <main style={page}>
      <h1 style={h1}>CV</h1>
      <p style={muted}>
        <code>DEFAULT_USER_ID</code> is not set. See <code>SETUP.md</code> step 3.
      </p>
    </main>
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Query parameters reach SQL as uuids; anything else would be a database error. */
export function asUuid(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value : null;
}

export const day = (d: Date) => d.toISOString().slice(0, 10);
