import "server-only";
import { deleteRecipient, registerRecipient } from "./recipient";

/**
 * The lifecycle-relevant subset of a Clerk webhook event. The route verifies
 * the signature before calling this; the dispatcher trusts `event` as already
 * authenticated.
 */
export type ClerkLifecycleEvent = {
  type: string;
  data: { id?: string };
};

/**
 * Lifecycle events that create or update a Recipient. `user.deleted` is
 * separate because it has different ordering rules.
 */
const REGISTERING_EVENTS = new Set(["user.created", "user.updated"]);

/**
 * Applies one verified Clerk lifecycle event to the local Recipient registry.
 *
 * All three user events are idempotent and safe to receive out of order:
 *
 * - `user.created` / `user.updated` register the identity unless it is
 *   tombstoned, so a duplicate event is a no-op and a stale creation cannot
 *   resurrect a deleted user.
 * - `user.deleted` purges the Recipient's active data and retains a tombstone.
 *   A repeated deletion is a safe no-op, and the tombstone blocks any later
 *   creation or update.
 *
 * Events for other objects, and payloads without a user ID, are ignored.
 */
export async function applyClerkLifecycleEvent(
  event: ClerkLifecycleEvent,
): Promise<void> {
  // Every user lifecycle event keys on `data.id`. A payload without one names
  // no identity, so there is nothing to register or purge; acknowledge it (the
  // route returns 200) rather than treating the delivery as a failure.
  const id = event.data.id;
  if (typeof id !== "string" || id.trim().length === 0) return;

  if (REGISTERING_EVENTS.has(event.type)) {
    await registerRecipient(id);
    return;
  }

  if (event.type === "user.deleted") {
    await deleteRecipient(id);
  }
}

/**
 * Synchronizes the signed-in user from a verified session. This is the
 * session-driven path the spec allows alongside webhooks: the caller has
 * already verified the Clerk session and passes its user ID. It follows the
 * same rules as a lifecycle event, so a session that outlives a deletion
 * cannot recreate the Inbox.
 *
 * Returns `true` when the identity is registered (or was already), and `false`
 * when it is tombstoned.
 */
export async function syncRecipientFromSession(
  clerkUserId: string,
): Promise<boolean> {
  return registerRecipient(clerkUserId);
}
