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

/**
 * Removes seeded rows for a suite. `eventIdPrefixes` match seeded Notification
 * and outbox event IDs (`<prefix>_<n>`); `recipientIds` are the exact test
 * Recipients the suite seeded. Deleting the Recipient cascades to its
 * Notifications and pending deliveries, so no `user_test_*` rows are left
 * behind.
 */
export async function cleanupSeededNotifications({
  eventIdPrefixes,
  recipientIds = [],
}: {
  eventIdPrefixes: string[];
  recipientIds?: string[];
}): Promise<void> {
  if (eventIdPrefixes.length > 0) {
    const matchesPrefix = (value: string) =>
      eventIdPrefixes.some((prefix) => value.startsWith(`${prefix}_`));

    const events = await db.orm.public.ProductEventOutbox
      .select("eventId")
      .all();
    const eventIds = events
      .map((event) => event.eventId)
      .filter(matchesPrefix);

    if (eventIds.length > 0) {
      await db.orm.public.Notification
        .where((notification) => notification.eventId.in(eventIds))
        .deleteAll();
      await db.orm.public.ProductEventOutbox
        .where((event) => event.eventId.in(eventIds))
        .deleteAll();
    }
  }

  if (recipientIds.length > 0) {
    await db.orm.public.Recipient
      .where((recipient) => recipient.id.in(recipientIds))
      .deleteAll();
  }
}
