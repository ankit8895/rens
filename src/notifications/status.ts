import "server-only";
import { db } from "../prisma/db";
import type { DeliveryStatus, EventStatus } from "./event";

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
