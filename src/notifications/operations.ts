import "server-only";
import { db } from "../prisma/db";
import { Delivery } from "./event";

/*
 * Module contract: every `recipientId` / identity this module reports comes
 * from the durable tables, and the module performs no authorization. It is
 * server-only operator inspection: the caller must be a trusted server-side
 * operator process (never a browser session), because it exposes failure state
 * across all Recipients.
 */

export type DeliveryStatusCounts = {
  pending: number;
  delivered: number;
  terminal: number;
};

/** Sanitized operational metrics across all accepted work. */
export type OperationalMetrics = {
  /** Accepted (outbox) events by lifecycle state. */
  events: { pending: number; complete: number };
  /** Delivery units by state, across every event. */
  deliveries: DeliveryStatusCounts;
  /** Tombstoned (deleted) Recipient identities retained for suppression. */
  tombstonedRecipients: number;
};

export async function getOperationalMetrics(): Promise<OperationalMetrics> {
  // Each count is one typed aggregate over its own model; the shape repeats
  // because Prisma 8 types `aggregate` per model, so a shared helper would need
  // a fragile cross-model union. The repetition is the typed API's, not ours.
  const [pendingEvents, completeEvents] = await Promise.all([
    db.orm.public.ProductEventOutbox.where({ status: "pending" }).aggregate(
      (aggregate) => ({ count: aggregate.count() }),
    ),
    db.orm.public.ProductEventOutbox.where({ status: "complete" }).aggregate(
      (aggregate) => ({ count: aggregate.count() }),
    ),
  ]);

  const [pending, delivered, terminal, tombstoned] = await Promise.all([
    db.orm.public.EventRecipientDelivery.where({ status: Delivery.pending }).aggregate(
      (aggregate) => ({ count: aggregate.count() }),
    ),
    db.orm.public.EventRecipientDelivery.where({ status: Delivery.delivered }).aggregate(
      (aggregate) => ({ count: aggregate.count() }),
    ),
    db.orm.public.EventRecipientDelivery.where({ status: Delivery.terminal }).aggregate(
      (aggregate) => ({ count: aggregate.count() }),
    ),
    db.orm.public.RecipientTombstone.aggregate((aggregate) => ({
      count: aggregate.count(),
    })),
  ]);

  return {
    events: { pending: pendingEvents.count, complete: completeEvents.count },
    deliveries: {
      pending: pending.count,
      delivered: delivered.count,
      terminal: terminal.count,
    },
    tombstonedRecipients: tombstoned.count,
  };
}

/** One sanitized terminal failure, without notification content. */
export type TerminalFailure = {
  eventId: string;
  eventType: string;
  recipientId: string;
  attempts: number;
  errorCode: string | null;
  updatedAt: string;
  /** Whether a deleted (tombstoned) Recipient owns this failure. */
  recipientDeleted: boolean;
};

export type TerminalFailurePage = {
  failures: TerminalFailure[];
  nextCursor: string | null;
};

export type TerminalFailureQuery = {
  limit?: number;
  cursor?: string;
};

type FailureCursor = { updatedAt: Date; id: number };

const DEFAULT_PAGE = 50;

function encodeCursor({ updatedAt, id }: FailureCursor): string {
  return Buffer.from(`${updatedAt.toISOString()}|${id}`, "utf8").toString(
    "base64url",
  );
}

function decodeCursor(cursor: string): FailureCursor | null {
  const raw = Buffer.from(cursor, "base64url").toString("utf8");
  const separator = raw.lastIndexOf("|");
  if (separator === -1) return null;

  const updatedAt = new Date(raw.slice(0, separator));
  const id = Number.parseInt(raw.slice(separator + 1), 10);
  if (Number.isNaN(updatedAt.getTime()) || !Number.isSafeInteger(id)) return null;

  return { updatedAt, id };
}

/**
 * Lists terminal delivery failures, newest-updated first, newest first with an
 * `(updatedAt, id)` tie-breaker so pagination is stable. Each row names the
 * pair and its sanitized error code; a Recipient that has since been deleted is
 * flagged so an operator knows the failure is not redrivable.
 */
export async function listTerminalFailures(
  { limit = DEFAULT_PAGE, cursor }: TerminalFailureQuery = {},
): Promise<TerminalFailurePage> {
  const decoded = cursor === undefined ? null : decodeCursor(cursor);
  const pageSize = Math.min(Math.max(limit, 1), 200);

  let query = db.orm.public.EventRecipientDelivery.select(
    "id",
    "eventId",
    "recipientId",
    "attempts",
    "lastErrorCode",
    "updatedAt",
  )
    .where({ status: Delivery.terminal })
    .orderBy((row) => row.updatedAt.desc())
    .orderBy((row) => row.id.desc());

  if (decoded !== null) {
    query = query.cursor(decoded);
  }

  const rows = await query.limit(pageSize + 1).all();
  const page = rows.slice(0, pageSize);
  const last = page.at(-1);

  const eventIds = [...new Set(page.map((row) => row.eventId))];
  const recipientIds = [...new Set(page.map((row) => row.recipientId))];

  const [events, tombstones] = await Promise.all([
    eventIds.length === 0
      ? []
      : db.orm.public.ProductEventOutbox.select("eventId", "eventType")
          .where((event) => event.eventId.in(eventIds))
          .all(),
    recipientIds.length === 0
      ? []
      : db.orm.public.RecipientTombstone.select("id")
          .where((tombstone) => tombstone.id.in(recipientIds))
          .all(),
  ]);

  const eventTypeById = new Map(events.map((event) => [event.eventId, event.eventType]));
  const deletedIds = new Set(tombstones.map((tombstone) => tombstone.id));

  return {
    failures: page.map((row) => ({
      eventId: row.eventId,
      eventType: eventTypeById.get(row.eventId) ?? "unknown",
      recipientId: row.recipientId,
      attempts: row.attempts,
      errorCode: row.lastErrorCode,
      updatedAt: row.updatedAt.toISOString(),
      recipientDeleted: deletedIds.has(row.recipientId),
    })),
    nextCursor:
      rows.length > pageSize && last !== undefined ? encodeCursor(last) : null,
  };
}

/**
 * Reads one event's sanitized delivery breakdown: status per Recipient and the
 * error code that made a failure terminal. Content-free; `null` when no event
 * has that ID.
 */
export type EventDeliveryReport = {
  eventId: string;
  eventType: string;
  status: string;
  recipients: Array<{
    recipientId: string;
    status: string;
    attempts: number;
    errorCode: string | null;
    recipientDeleted: boolean;
  }>;
};

export async function getEventDeliveryReport(
  eventId: string,
): Promise<EventDeliveryReport | null> {
  const event = await db.orm.public.ProductEventOutbox
    .select("eventId", "eventType", "status")
    .first({ eventId });
  if (event === null) return null;

  const deliveries = await db.orm.public.EventRecipientDelivery
    .select("recipientId", "status", "attempts", "lastErrorCode")
    .where({ eventId })
    .orderBy((row) => row.recipientId.asc())
    .all();

  const recipientIds = deliveries.map((delivery) => delivery.recipientId);
  const tombstones =
    recipientIds.length === 0
      ? []
      : await db.orm.public.RecipientTombstone.select("id")
          .where((tombstone) => tombstone.id.in(recipientIds))
          .all();
  const deletedIds = new Set(tombstones.map((tombstone) => tombstone.id));

  return {
    eventId: event.eventId,
    eventType: event.eventType,
    status: event.status,
    recipients: deliveries.map((delivery) => ({
      recipientId: delivery.recipientId,
      status: delivery.status,
      attempts: delivery.attempts,
      errorCode: delivery.lastErrorCode,
      recipientDeleted: deletedIds.has(delivery.recipientId),
    })),
  };
}
