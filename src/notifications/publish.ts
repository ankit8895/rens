import "server-only";
import { db } from "../prisma/db";
import {
  type ProductEvent,
  type PublishResult,
  validateProductEvent,
} from "./event";

const UNIQUE_VIOLATION_SQLSTATE = "23505";
const OUTBOX_UNIQUE_CONSTRAINT = "ProductEventOutbox_pkey";

type SqlErrorDetails = {
  sqlState?: string;
  constraint?: string;
  cause?: unknown;
};

function findSqlError(error: unknown, depth = 0): SqlErrorDetails | null {
  if (typeof error !== "object" || error === null || depth > 3) {
    return null;
  }

  const candidate = error as SqlErrorDetails;
  if (candidate.sqlState || candidate.constraint) {
    return candidate;
  }

  return findSqlError(candidate.cause, depth + 1);
}

function isOutboxEventIdConflict(error: unknown): boolean {
  const details = findSqlError(error);
  return (
    details?.sqlState === UNIQUE_VIOLATION_SQLSTATE &&
    details.constraint === OUTBOX_UNIQUE_CONSTRAINT
  );
}

export async function publishProductEvent(
  event: ProductEvent,
): Promise<PublishResult> {
  const invalidCode = validateProductEvent(event);
  if (invalidCode) {
    return { accepted: false, code: invalidCode };
  }

  try {
    const outcome = await db.transaction(async (tx) => {
      const recipients = await tx.orm.public.Recipient
        .select("id")
        .where((recipient) => recipient.id.in(event.recipients))
        .all();

      if (recipients.length !== event.recipients.length) {
        return { accepted: false as const, code: "invalid_recipient" as const };
      }

      await tx.orm.public.ProductEventOutbox.create({
        eventId: event.eventId,
        eventType: event.eventType,
        schemaVersion: event.schemaVersion,
      });

      for (const recipientId of event.recipients) {
        await tx.orm.public.Notification.create({
          recipientId,
          eventId: event.eventId,
          title: event.title,
          message: event.message,
          destination: event.destination ?? null,
        });
      }

      return { accepted: true as const, eventId: event.eventId };
    });

    return outcome;
  } catch (error) {
    if (isOutboxEventIdConflict(error)) {
      return { accepted: false, code: "duplicate_event" };
    }

    throw error;
  }
}
