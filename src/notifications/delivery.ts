import "server-only";
import { db } from "../prisma/db";
import { Delivery } from "./event";
import { publishInboxChange } from "./live/broker";

/**
 * How an attempt to deliver one event to one Recipient ended.
 */
export type DeliveryOutcome =
  | { outcome: "delivered" }
  | { outcome: "transient"; errorCode: string }
  | { outcome: "terminal"; errorCode: string };

/**
 * A claimed unit of delivery work: one event-recipient pair together with the
 * content the event delivers.
 *
 * `attempts` is the number of failed attempts already recorded for the pair, so
 * a strategy can decide whether a failure is still retryable.
 */
export type DeliveryClaim = {
  eventId: string;
  recipientId: string;
  attempts: number;
  title: string;
  message: string;
  destination: string | null;
};

/**
 * Processes one claimed event-recipient pair. The production strategy writes
 * that Recipient's Notification; a test can inject a strategy that reports
 * faults. A thrown error is treated as a transient failure.
 */
export type DeliveryStrategy = (claim: DeliveryClaim) => Promise<DeliveryOutcome>;

/**
 * The number of failed attempts after which a transient failure becomes a
 * terminal outcome, so a persistent fault stops producing endless work.
 */
export const MAX_DELIVERY_ATTEMPTS = 5;

/** How long a claim is reserved before another worker may retry it. */
const CLAIM_LEASE_MS = 60_000;

/**
 * Exponential backoff before the next attempt, given the number of failed
 * attempts so far: 30s, 1m, 2m, 4m, … capped at an hour.
 */
export function backoffForAttempts(attempts: number): number {
  const base = 30_000;
  const cap = 60 * 60_000;
  return Math.min(base * 2 ** Math.max(0, attempts - 1), cap);
}

/**
 * Classifies an unknown thrown value. A delivery strategy that throws is taken
 * to be reporting a transient fault; anything else would need a stable code
 * from the strategy, which the injected and production strategies instead
 * report by returning an outcome.
 */
export function classifyThrown(): DeliveryOutcome {
  return { outcome: "transient", errorCode: "delivery_failed" };
}

export type ProcessOptions = {
  /** Clock used to judge due work and schedule backoff. Defaults to the wall clock. */
  now?: () => Date;
  /** The strategy that delivers one claimed pair. Defaults to writing the Notification. */
  deliver?: DeliveryStrategy;
  /** The maximum number of pairs to claim in this pass. */
  limit?: number;
};

export type ProcessResult = {
  claimed: number;
  delivered: number;
  retried: number;
  failed: number;
};

/**
 * The production delivery strategy: idempotently write the Recipient's
 * Notification for the claimed event. The `(recipientId, eventId)` unique
 * constraint makes a repeat delivery a no-op.
 *
 * A Recipient that is no longer registered (deleted or unknown after acceptance)
 * cannot own an Inbox item; that is a permanent failure, recorded as terminal
 * rather than retried forever.
 */
export async function deliverToInbox(claim: DeliveryClaim): Promise<DeliveryOutcome> {
  const recipient = await db.orm.public.Recipient.select("id")
    .first({ id: claim.recipientId });

  if (recipient === null) {
    return { outcome: "terminal", errorCode: "invalid_recipient" };
  }

  try {
    await db.orm.public.Notification.createAll(
      [
        {
          recipientId: claim.recipientId,
          eventId: claim.eventId,
          title: claim.title,
          message: claim.message,
          destination: claim.destination,
        },
      ],
      { onConflict: "skip", conflictOn: ["recipientId", "eventId"] },
    );
  } catch (error) {
    // A recipient deleted between the check and the write surfaces as a
    // foreign-key violation; treat it the same way.
    if (isForeignKeyViolation(error)) {
      return { outcome: "terminal", errorCode: "invalid_recipient" };
    }
    throw error;
  }

  return { outcome: "delivered" };
}

function isForeignKeyViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "sqlState" in error &&
    (error as { sqlState?: unknown }).sqlState === "23503"
  );
}

/**
 * Claims up to `limit` due event-recipient pairs, reserving each with a lease so
 * that concurrent workers do not process the same pair. Recipients are claimed
 * and processed independently of one another.
 */
async function claimDueDeliveries(
  now: Date,
  limit: number,
): Promise<DeliveryClaim[]> {
  return db.transaction(async (tx) => {
    const due = await tx.orm.public.EventRecipientDelivery.where({
      status: "pending",
    })
      .where((delivery) => delivery.nextAttemptAt.lte(now))
      .orderBy((delivery) => delivery.nextAttemptAt.asc())
      .orderBy((delivery) => delivery.id.asc())
      .limit(limit)
      .forUpdate({ skipLocked: true })
      .all();

    if (due.length === 0) return [];

    const eventIds = [...new Set(due.map((delivery) => delivery.eventId))];
    const events = await tx.orm.public.ProductEventOutbox
      .select("eventId", "title", "message", "destination")
      .where((event) => event.eventId.in(eventIds))
      .all();
    const contentByEvent = new Map(events.map((event) => [event.eventId, event]));

    const leasedUntil = new Date(now.getTime() + CLAIM_LEASE_MS);

    for (const delivery of due) {
      const content = contentByEvent.get(delivery.eventId);
      const processable =
        content !== undefined &&
        content.title !== null &&
        content.message !== null;

      if (!processable) {
        // The event vanished or its payload was already discarded, so the pair
        // cannot be delivered. Record it terminal so it is not re-claimed
        // forever (a discarded payload means the event has already settled).
        await tx.orm.public.EventRecipientDelivery.where({
          id: delivery.id,
        }).update({
          status: Delivery.terminal,
          attempts: delivery.attempts + 1,
          lastErrorCode: "event_payload_missing",
        });
        continue;
      }

      // Reserve the pair with a lease; it is handed off to the strategy below.
      await tx.orm.public.EventRecipientDelivery.where({ id: delivery.id }).update({
        nextAttemptAt: leasedUntil,
      });
    }

    return due.flatMap((delivery) => {
      const content = contentByEvent.get(delivery.eventId);
      if (
        !content ||
        content.title === null ||
        content.message === null
      ) {
        return [];
      }

      return [
        {
          eventId: delivery.eventId,
          recipientId: delivery.recipientId,
          attempts: delivery.attempts,
          title: content.title,
          message: content.message,
          destination: content.destination,
        },
      ];
    });
  });
}

/**
 * Records one delivery attempt's outcome and the next step for that pair.
 */
async function recordOutcome(
  claim: DeliveryClaim,
  outcome: DeliveryOutcome,
  now: Date,
): Promise<void> {
  if (outcome.outcome === "delivered") {
    await db.orm.public.EventRecipientDelivery.where({
      eventId: claim.eventId,
      recipientId: claim.recipientId,
    }).update({
      status: Delivery.delivered,
      attempts: claim.attempts + 1,
      deliveredAt: now,
      lastErrorCode: null,
    });
    // The Recipient's Inbox just changed; tell connected sessions. The signal
    // is published only after the Notification is durable, so a client that
    // refetches on it already sees the new item.
    await publishInboxChange(claim.recipientId, "notification");
    return;
  }

  if (outcome.outcome === "transient") {
    const attempts = claim.attempts + 1;
    await db.orm.public.EventRecipientDelivery.where({
      eventId: claim.eventId,
      recipientId: claim.recipientId,
    }).update({
      status: Delivery.pending,
      attempts,
      nextAttemptAt: new Date(now.getTime() + backoffForAttempts(attempts)),
      lastErrorCode: outcome.errorCode,
    });
    return;
  }

  await db.orm.public.EventRecipientDelivery.where({
    eventId: claim.eventId,
    recipientId: claim.recipientId,
  }).update({
    status: Delivery.terminal,
    attempts: claim.attempts + 1,
    lastErrorCode: outcome.errorCode,
  });
}

/**
 * Marks each pending event complete once every Recipient has either a durable
 * Notification or a recorded terminal failure.
 *
 * The raw payload is discarded once no redrivable delivery remains: every
 * delivery is either delivered or terminal for a Recipient that cannot be
 * brought back (deleted, i.e. tombstoned). A terminal failure for a Recipient
 * that still exists stays redrivable, so its content is kept until ticket 06's
 * redrive can resolve it.
 *
 * A pending event with no deliveries and no content is marked terminal instead
 * of complete: it has nothing to deliver and no successful outcome to report.
 *
 * The sweep is not limited to events claimed in this pass. It re-examines every
 * event still marked pending, so an event whose last delivery finished but whose
 * settlement was interrupted (a crash between recording and settling) is still
 * completed on a later pass rather than stranded forever.
 */
async function settleEvents(now: Date): Promise<void> {
  const openEvents = await db.orm.public.ProductEventOutbox
    .select("eventId")
    .where((event) => event.status.eq("pending"))
    .all();

  for (const { eventId } of openEvents) {
    const deliveries = await db.orm.public.EventRecipientDelivery
      .select("status", "recipientId")
      .where({ eventId })
      .all();

    const pending = deliveries.filter((d) => d.status === "pending").length;
    if (pending > 0) continue;

    const terminal = deliveries.filter((d) => d.status === "terminal");
    // Content may go when nothing can be redriven: every delivery succeeded, or
    // every failure belongs to a Recipient that is now deleted (its terminal
    // outcome is final). A terminal failure for a Recipient that still exists
    // stays redrivable, so its content is kept for ticket 06. An event with no
    // deliveries at all has nothing left to deliver, so its content is gone too.
    const discardable =
      terminal.length === 0 || (await allTombstoned(terminal));

    await db.orm.public.ProductEventOutbox.where({ eventId }).update({
      status: "complete",
      completedAt: now,
      ...(discardable
        ? { title: null, message: null, destination: null }
        : {}),
    });
  }
}

/**
 * Whether every one of these deliveries belongs to a deleted (tombstoned)
 * Recipient, so none of their terminal outcomes can be redriven.
 */
async function allTombstoned(
  deliveries: Array<{ recipientId: string }>,
): Promise<boolean> {
  const recipientIds = deliveries.map((delivery) => delivery.recipientId);
  if (recipientIds.length === 0) return false;

  const tombstones = await db.orm.public.RecipientTombstone
    .select("id")
    .where((tombstone) => tombstone.id.in(recipientIds))
    .all();

  return tombstones.length === recipientIds.length;
}

/**
 * Runs one delivery pass: claim due work, process each event-recipient pair
 * independently, record outcomes, and settle events whose work is finished.
 * A transient failure is retried with backoff; the last permitted failure
 * becomes terminal without blocking other Recipients.
 */
export async function processNotificationDeliveries(
  options: ProcessOptions = {},
): Promise<ProcessResult> {
  const clock = options.now ?? (() => new Date());
  const deliver = options.deliver ?? deliverToInbox;
  const limit = options.limit ?? 100;

  const claims = await claimDueDeliveries(clock(), limit);
  const result: ProcessResult = {
    claimed: claims.length,
    delivered: 0,
    retried: 0,
    failed: 0,
  };

  for (const claim of claims) {
    let outcome: DeliveryOutcome;
    try {
      outcome = await deliver(claim);
    } catch {
      outcome = classifyThrown();
    }

    // A transient failure that has used its last attempt becomes terminal.
    if (
      outcome.outcome === "transient" &&
      claim.attempts + 1 >= MAX_DELIVERY_ATTEMPTS
    ) {
      outcome = { outcome: "terminal", errorCode: outcome.errorCode };
    }

    await recordOutcome(claim, outcome, clock());

    if (outcome.outcome === "delivered") result.delivered += 1;
    else if (outcome.outcome === "transient") result.retried += 1;
    else result.failed += 1;
  }

  await settleEvents(clock());

  return result;
}
