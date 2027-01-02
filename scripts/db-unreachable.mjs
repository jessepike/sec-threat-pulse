// Tells a database that did not answer apart from a migration that failed. The production build
// runs db-migrate first; when Neon cannot be reached (a spent compute quota, a suspended endpoint, a
// network failure) every deploy failed, so no fix could ship until the database came back (Nov 28 to
// Dec 1, 2026). An unreachable database now lets the build go on. A migration that ran and failed
// still stops it.

const UNREACHABLE = [
  /error connecting to database/i,
  /fetch failed/i,
  /exceeded the compute time quota/i,
  /exceeded the data transfer quota/i,
  /exceeded the quota/i,
  /HTTP status 402\b/i,
  /endpoint (?:is )?(?:disabled|suspended)/i,
  /\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT)\b/,
  /HTTP status 5\d\d/i,
  // postgres.js connection errors (Dec 2026 move to Supabase)
  /\b(?:CONNECT_TIMEOUT|CONNECTION_CLOSED|CONNECTION_ENDED|CONNECTION_DESTROYED)\b/,
];

/** Every message on the error's cause chain, outermost first (at most 5 deep). */
export function errorChain(e) {
  const out = [];
  let cur = e;
  for (let depth = 0; cur != null && depth < 5; depth++) {
    const msg = cur instanceof Error ? cur.message : String(cur);
    const code = cur && typeof cur === "object" && typeof cur.code === "string" ? cur.code : "";
    out.push(code ? `${msg} ${code}` : msg);
    cur = cur instanceof Error ? cur.cause : null;
  }
  return out;
}

/** True when the error says the database could not be reached, not that a migration failed. */
export function isUnreachable(e) {
  return errorChain(e).some((m) => UNREACHABLE.some((re) => re.test(m)));
}
