/**
 * Supabase session pooler (port 5432) allows only `pool_size` clients (often 15).
 * The app must use transaction mode (port 6543). Migrations need a direct session, not that pool.
 */

function query(raw: string): { base: string; params: URLSearchParams } {
  const i = raw.indexOf('?');
  return { base: i === -1 ? raw : raw.slice(0, i), params: new URLSearchParams(i === -1 ? '' : raw.slice(i + 1)) };
}

/** Runtime URL for Prisma Client. Session-mode pooler is rewritten to transaction mode. */
export function runtimeDatabaseUrl(raw: string): string {
  if (!raw.includes('pooler.supabase.com')) return raw;
  const { base, params } = query(raw.replace(/(pooler\.supabase\.com):5432\b/, '$1:6543'));
  if (!params.has('pgbouncer')) params.set('pgbouncer', 'true');
  // 3, not 1: with a single connection any query issued while a transaction is open waits for that
  // transaction and times out (this broke contract creation in production). The transaction pooler multiplexes them.
  if (!params.has('connection_limit')) params.set('connection_limit', '3');
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

/**
 * Migrate URL. Prefers DIRECT_URL. Otherwise a Supabase pooler URL is used in SESSION mode (port 5432):
 * migrations need a session (not the transaction pooler), and the direct host db.<ref>.supabase.co is
 * IPv6-only, so it is unreachable from most networks. One migrate run from one machine stays far below
 * the session pool's client cap (the cap was only a problem when the Vercel build ran migrations).
 */
export function migrateDatabaseUrl(raw: string, direct = process.env.DIRECT_URL): string {
  if (direct) return direct;
  if (!raw.includes('pooler.supabase.com')) return raw;
  const { base, params } = query(raw.replace(/(pooler\.supabase\.com):6543\b/, '$1:5432'));
  params.delete('pgbouncer');
  params.delete('connection_limit');
  if (!params.has('sslmode')) params.set('sslmode', 'require');
  return `${base}?${params.toString()}`;
}
