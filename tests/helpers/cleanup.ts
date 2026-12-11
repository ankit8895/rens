import { db } from "../../src/prisma/db";

/**
 * Removes a suite's test data. `recipientIds` are exact test Recipients;
 * `eventIds` are exact test event IDs; `eventIdPrefixes` match seeded event
 * IDs whose names start with `<prefix>_`. Deleting in child-before-parent order
 * leaves no `user_test_*` / `evt_test_*` rows behind.
 *
 * `OperatorAction` rows are removed first: the audit table has no foreign keys
 * (it outlives the work it describes), so nothing cascades to it.
 */
export async function cleanupNotificationTestData({
  recipientIds = [],
  eventIds = [],
  eventIdPrefixes = [],
}: {
  recipientIds?: string[];
  eventIds?: string[];
  eventIdPrefixes?: string[];
}): Promise<void> {
  const matchingEventIds =
    eventIdPrefixes.length === 0
      ? []
      : (await db.orm.public.ProductEventOutbox.select("eventId").all())
          .map((event) => event.eventId)
          .filter((eventId) =>
            eventIdPrefixes.some((prefix) => eventId.startsWith(`${prefix}_`)),
          );
  const allEventIds = [...eventIds, ...matchingEventIds];

  await removeOperatorActions(allEventIds, recipientIds);

  if (allEventIds.length > 0) {
    await db.orm.public.EventRecipientDelivery
      .where((delivery) => delivery.eventId.in(allEventIds))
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

  if (allEventIds.length > 0) {
    await db.orm.public.Notification
      .where((notification) => notification.eventId.in(allEventIds))
      .deleteAll();
    await db.orm.public.ProductEventOutbox
      .where((event) => event.eventId.in(allEventIds))
      .deleteAll();
  }

  if (recipientIds.length > 0) {
    await db.orm.public.Recipient
      .where((recipient) => recipient.id.in(recipientIds))
      .deleteAll();
    await db.orm.public.RecipientTombstone
      .where((tombstone) => tombstone.id.in(recipientIds))
      .deleteAll();
  }
}

/** Removes audit rows for the given events or Recipients. Content-free table. */
async function removeOperatorActions(
  eventIds: string[],
  recipientIds: string[],
): Promise<void> {
  if (eventIds.length > 0) {
    await db.orm.public.OperatorAction
      .where((action) => action.eventId.in(eventIds))
      .deleteAll();
  }

  if (recipientIds.length > 0) {
    await db.orm.public.OperatorAction
      .where((action) => action.recipientId.in(recipientIds))
      .deleteAll();
  }
}
