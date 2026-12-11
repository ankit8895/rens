import "server-only";
import { db } from "../prisma/db";
import type { DeliveryStatus, EventStatus } from "./event";

/*
 * Module contract: every `recipientId` this module accepts must come from a
 * verified server-side source — a verified `auth()` session, a Clerk lifecycle
 * event whose signature has been verified, or a row this module itself read —
 * never from a client-supplied identity. The module performs no authorization
 * of its own.
 */

/**
 * Durable event-level delivery status: pending until every Recipient has a
 * durable Notification or a recorded terminal failure, then complete. This is
 * the operator-facing read used by later tickets; it never exposes content.
 */
export type EventDeliveryState = {
  eventId: string;
  status: EventStatus;
  pending: number;
  delivered: number;
  terminal: number;
  completedAt: string | null;
};

export async function getEventDeliveryState(
  eventId: string,
): Promise<EventDeliveryState | null> {
  const event = await db.orm.public.ProductEventOutbox
    .select("eventId", "status", "completedAt")
    .first({ eventId });
  if (event === null) return null;

  const deliveries = await db.orm.public.EventRecipientDelivery
    .select("status")
    .where({ eventId })
    .all();

  const count = (status: DeliveryStatus) =>
    deliveries.filter((delivery) => delivery.status === status).length;

  return {
    eventId: event.eventId,
    status: event.status === "complete" ? "complete" : "pending",
    pending: count("pending"),
    delivered: count("delivered"),
    terminal: count("terminal"),
    completedAt: event.completedAt ? event.completedAt.toISOString() : null,
  };
}

/**
 * The content an accepted event still holds: its title and message, or `null`
 * once settlement has discarded them (every Recipient delivered, or every
 * terminal failure is a deleted Recipient's). Nullable because a completed
 * event with a redrivable terminal failure keeps its content for ticket 06.
 */
export type EventContent = {
  title: string | null;
  message: string | null;
};

/**
 * Reads the content of an accepted event by ID. This is the seam an operator or
 * a redrive path uses when it needs what an event says, rather than only its
 * delivery counts. Returns `null` when no event has that ID.
 */
export async function getEventContent(
  eventId: string,
): Promise<EventContent | null> {
  const event = await db.orm.public.ProductEventOutbox
    .select("title", "message")
    .first({ eventId });

  return event === null
    ? null
    : { title: event.title, message: event.message };
}

/**
 * One Recipient's sanitized delivery outcome: its status and, for a terminal
 * failure, the error code that made it permanent. Content-free, by design —
 * this is the per-Recipient detail an operator reads before deciding whether
 * to redrive. Returns `null` when the pair has no delivery row.
 */
export type DeliveryOutcomeState = {
  status: DeliveryStatus;
  errorCode: string | null;
};

export async function getDeliveryOutcome(
  eventId: string,
  recipientId: string,
): Promise<DeliveryOutcomeState | null> {
  const delivery = await db.orm.public.EventRecipientDelivery
    .select("status", "lastErrorCode")
    .first({ eventId, recipientId });

  return delivery === null
    ? null
    : {
        status: delivery.status as DeliveryStatus,
        errorCode: delivery.lastErrorCode,
      };
}

