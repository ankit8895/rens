import "server-only";
import { positiveIntFromEnv } from "./event";
import type { Transaction } from "./lock";

/**
 * Pre-acceptance volume limits: how many Delivery rows may be durably accepted
 * in a rolling window before further publishes are deferred. The window is
 * measured on Delivery acceptance, not on Notification delivery, so the limit
 * applies before work is accepted (spec: "Apply configurable volume limits
 * before acceptance… never silently revoke or discard accepted work").
 *
 * Rejecting before the outbox insert is what keeps accepted work untouched: a
 * deferred publish writes nothing, and a later retry is a fresh, independent
 * request. A full queue therefore never revokes an already accepted event.
 */
export type VolumeLimits = {
  maxDeliveriesPerWindow: number;
  windowMs: number;
};

export const DEFAULT_VOLUME_LIMITS: VolumeLimits = {
  maxDeliveriesPerWindow: 10_000,
  windowMs: 60_000,
};

export function volumeLimits(): VolumeLimits {
  return {
    maxDeliveriesPerWindow: positiveIntFromEnv(
      "NOTIFICATIONS_MAX_DELIVERIES_PER_WINDOW",
      DEFAULT_VOLUME_LIMITS.maxDeliveriesPerWindow,
    ),
    windowMs: positiveIntFromEnv(
      "NOTIFICATIONS_VOLUME_WINDOW_MS",
      DEFAULT_VOLUME_LIMITS.windowMs,
    ),
  };
}

export type VolumeDecision =
  | { allowed: true }
  | { allowed: false; retryAfterMs: number };

/**
 * Decides whether `requestedDeliveries` more Delivery rows fit in the rolling
 * window that ends at `now`. Counts rows already accepted inside the window
 * `[now - windowMs, now]`. When over budget, reports how long until enough of
 * the oldest in-window rows age out to make room, so a caller can return a
 * retryable response instead of losing the work.
 *
 * Must run inside the acceptance transaction so the count and the subsequent
 * insert see one consistent snapshot.
 */
export async function checkVolumeBudget(
  tx: Transaction,
  requestedDeliveries: number,
  now: Date,
  limits: VolumeLimits = volumeLimits(),
): Promise<VolumeDecision> {
  if (requestedDeliveries <= 0) return { allowed: true };

  const windowStart = new Date(now.getTime() - limits.windowMs);

  const { count } = await tx.orm.public.EventRecipientDelivery.where((delivery) =>
    delivery.createdAt.gte(windowStart),
  )
    .where((delivery) => delivery.createdAt.lte(now))
    .aggregate((aggregate) => ({ count: aggregate.count() }));

  const overflow = count + requestedDeliveries - limits.maxDeliveriesPerWindow;
  if (overflow <= 0) return { allowed: true };

  // The overflow oldest rows must age out of the window before the request
  // fits. Find the createdAt of the last one still inside it; `retryAfterMs` is
  // when that row leaves the window. One row is all this needs, so `.first()`
  // (with the offset choosing which row) — `.all()` would read and discard a
  // page.
  const lastToExpire = await tx.orm.public.EventRecipientDelivery.select("createdAt")
    .where((delivery) => delivery.createdAt.gte(windowStart))
    .where((delivery) => delivery.createdAt.lte(now))
    .orderBy((delivery) => delivery.createdAt.asc())
    .offset(overflow - 1)
    .first();

  // The window is closed at both ends: `windowStart` is inclusive, so the oldest
  // overflow row still counts at exactly `createdAt + windowMs`. Report the
  // first instant it is genuinely outside the window (`+ 1`), or a retry at
  // exactly `retryAfterMs` would be deferred again.
  const retryAfterMs =
    lastToExpire === null
      ? limits.windowMs
      : Math.max(
          1,
          lastToExpire.createdAt.getTime() + limits.windowMs - now.getTime() + 1,
        );

  return { allowed: false, retryAfterMs };
}
