import { db } from "../../src/prisma/db";

export async function cleanupNotificationTestData({
  recipientIds,
  eventIds,
}: {
  recipientIds: string[];
  eventIds: string[];
}): Promise<void> {
  if (eventIds.length > 0) {
    await db.orm.public.EventRecipientDelivery
      .where((delivery) => delivery.eventId.in(eventIds))
      .deleteAll();
  }

  if (recipientIds.length > 0) {
    await db.orm.public.EventRecipientDelivery
      .where((delivery) => delivery.recipientId.in(recipientIds))
      .deleteAll();
  }

  if (recipientIds.length > 0) {
    await db.orm.public.Notification
      .where((notification) => notification.recipientId.in(recipientIds))
      .deleteAll();
  }

  if (eventIds.length > 0) {
    await db.orm.public.Notification
      .where((notification) => notification.eventId.in(eventIds))
      .deleteAll();
    await db.orm.public.ProductEventOutbox
      .where((event) => event.eventId.in(eventIds))
      .deleteAll();
  }

  if (recipientIds.length > 0) {
    await db.orm.public.Recipient
      .where((recipient) => recipient.id.in(recipientIds))
      .deleteAll();
  }
}
