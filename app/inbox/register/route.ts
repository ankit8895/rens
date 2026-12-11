import { auth } from "@clerk/nextjs/server";
import { syncRecipientFromSession } from "@/src/notifications/lifecycle";

/**
 * Session-driven Recipient sync.
 *
 * A verified Clerk session registers the signed-in user in the local Recipient
 * registry, so a producer can address them even when their `user.created`
 * webhook was missed or delayed. The client fires this once per signed-in
 * browser session.
 *
 * This is a route handler rather than a write inside the Inbox page's render:
 * Next.js forbids mutating data during a Server Component render, and a page
 * render also happens for prefetches.
 *
 * The identity comes from `auth()` only, never from the request body. The sync
 * is idempotent and refuses a tombstoned identity, so a stale session cannot
 * recreate a deleted Inbox.
 */
export async function POST(): Promise<Response> {
  const { userId } = await auth();

  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  await syncRecipientFromSession(userId);

  return new Response(null, { status: 204 });
}
