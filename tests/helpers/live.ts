import { Client } from "pg";

/**
 * Primitives shared by the live-Inbox suites. Each was copy-pasted into
 * `inbox-live-signals`, `broker-disconnect`, and `inbox-stream` before this
 * existed; a change to any of them now lands in one place.
 */

/** The largest integer `setTimeout` honours without firing immediately. */
const MAX_TIMER_MS = 2_147_483_647;

/**
 * Polls until `predicate` holds, or throws once the budget elapses. Use it to
 * await a condition the code reports by side effect (a subscriber's callback,
 * another process's write). Prefer an ordering barrier — publish the second
 * thing and assert both — where the outcome is observable directly; a poll
 * cannot prove absence, only that nothing arrived in the window it watched.
 */
export async function waitFor(
  predicate: () => boolean,
  { timeoutMs = 5_000, intervalMs = 25 } = {},
): Promise<void> {
  const deadline = Date.now() + Math.min(timeoutMs, MAX_TIMER_MS);
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error("Timed out waiting for the condition");
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/**
 * The same connection string with a fixed `application_name`, so a test can
 * target exactly the backend it created and nothing else. `pg` maps a
 * `application_name` query parameter onto the connection's identity.
 */
export function withApplicationName(
  connectionString: string,
  name: string,
): string {
  const url = new URL(connectionString);
  url.searchParams.set("application_name", name);
  return url.toString();
}

/**
 * Ends every backend whose `application_name` is `name` — the connection loss
 * an instance sees when its database connection drops — and returns how many
 * were ended. Targeted by name so no other connection is touched.
 *
 * `adminConnectionString` must be a URL whose own `application_name` is not
 * `name`, or the terminating session would match itself (excluded here, but
 * keeping them distinct is what makes the count meaningful).
 */
export async function terminateBackendsNamed(
  adminConnectionString: string,
  name: string,
): Promise<number> {
  const admin = new Client({ connectionString: adminConnectionString });
  await admin.connect();
  try {
    const ended = await admin.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
       WHERE application_name = $1 AND pid <> pg_backend_pid()`,
      [name],
    );
    return ended.rowCount ?? 0;
  } finally {
    await admin.end();
  }
}
