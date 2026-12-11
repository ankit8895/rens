/**
 * Framework-agnostic helpers for the session-driven Recipient sync.
 *
 * Kept free of React and browser globals so the once-per-session rule and the
 * request can be tested in Node; the component supplies the storage and fetch.
 */
export type SessionStorageLike = Pick<Storage, "getItem" | "setItem">;

const FLAG_PREFIX = "inbox-recipient-synced:";

export function sessionSyncFlag(userId: string): string {
  return `${FLAG_PREFIX}${userId}`;
}

/**
 * Whether this browser session already synced this identity. A missing or
 * unreadable store means "sync": registering twice is harmless, so the guard
 * fails open.
 */
export function alreadySyncedInSession(
  userId: string,
  storage: SessionStorageLike | null | undefined,
): boolean {
  if (!storage) return false;

  try {
    return storage.getItem(sessionSyncFlag(userId)) === "1";
  } catch {
    return false;
  }
}

/** Records the sync for the rest of the browser session. */
export function rememberSyncedInSession(
  userId: string,
  storage: SessionStorageLike | null | undefined,
): void {
  if (!storage) return;

  try {
    storage.setItem(sessionSyncFlag(userId), "1");
  } catch {
    // Storage can be unavailable or full; the sync still happened, so a later
    // load simply attempts the idempotent request again.
  }
}

/**
 * Asks the server to register the verified session's Recipient. Resolves
 * `true` when the request succeeded; a failure is not fatal, because the next
 * signed-in load retries.
 */
export async function registerSessionRecipient(
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetchImpl("/inbox/register", { method: "POST" });
    return response.ok;
  } catch {
    return false;
  }
}
