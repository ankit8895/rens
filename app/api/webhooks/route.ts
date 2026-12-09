import { verifyWebhook } from "@clerk/nextjs/webhooks";
import type { NextRequest } from "next/server";
import { applyClerkLifecycleEvent } from "@/src/notifications/lifecycle";

/**
 * Clerk lifecycle webhook.
 *
 * Delivery carries no user session, so `verifyWebhook` is the whole check: it
 * validates the Svix signature against `CLERK_WEBHOOK_SIGNING_SECRET` and
 * rejects anything unsigned or forged. A 2xx acknowledges receipt; a 4xx tells
 * Svix to retry. Applying the event is idempotent, so Svix's normal duplicate
 * deliveries (and Dashboard replay) are harmless.
 */
export async function POST(request: NextRequest): Promise<Response> {
  let event: Awaited<ReturnType<typeof verifyWebhook>>;
  try {
    event = await verifyWebhook(request);
  } catch {
    // No details in the response: a verification failure must not become an
    // oracle for guessing the signing secret.
    return new Response("Invalid signature", { status: 400 });
  }

  await applyClerkLifecycleEvent(event);

  return new Response("OK", { status: 200 });
}
