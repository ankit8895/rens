import "server-only";
import { db } from "../prisma/db";
import {
  type ProductEvent,
  type PublishResult,
  validateProductEvent,
} from "./event";

export async function publishProductEvent(
  event: ProductEvent,
): Promise<PublishResult> {
  const invalidCode = validateProductEvent(event);
  if (invalidCode) {
    return { accepted: false, code: invalidCode };
  }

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
}
