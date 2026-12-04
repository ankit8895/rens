import { db } from "../../src/prisma/db";

/**
 * Inserts a Recipient and exactly `count` Notifications for them with a chosen
 * creation instant, bypassing the delivery pass so ordering ties are
 * deterministic. Event IDs are `<eventIdPrefix>_<n>`.
 *
 * Read state is chosen by index, where index `0` is the OLDEST row (Inbox order
 * is `createdAt DESC, id DESC`). Pass `readOldest` to mark a contiguous run from
 * the oldest, or `readIndexes` to name exact rows — useful for putting unread
 * rows beyond the first page so "filter before paginate" is observable.
 *
 * `readOldest`/`readIndexes` choose the read rows. Rows are tagged with a
 * product event type no test reads; `cleanupNotificationTestData` removes them by
 * event-ID prefix and Recipient.
 */
export async function seedNotifications({
  recipientId,
  count,
  eventIdPrefix,
  createdAt,
  readOldest = 0,
  readIndexes,
  destination = null,
}: {
  recipientId: string;
  count: number;
  eventIdPrefix: string;
  createdAt: Date;
  readOldest?: number;
  readIndexes?: number[];
  destination?: string | null;
}): Promise<void> {
  await db.orm.public.Recipient.upsert({
    create: { id: recipientId },
    update: {},
  });

  const readSet =
    readIndexes === undefined
      ? (index: number) => index < readOldest
      : (index: number) => readIndexes.includes(index);

  const eventIds = Array.from(
    { length: count },
    (_, index) => `${eventIdPrefix}_${index}`,
  );

  await db.orm.public.ProductEventOutbox.createAll(
    eventIds.map((eventId) => ({
      eventId,
      eventType: "seed.placeholder",
      schemaVersion: 1,
      status: "complete",
      completedAt: createdAt,
    })),
  );

  await db.orm.public.Notification.createAll(
    eventIds.map((eventId, index) => ({
      recipientId,
      eventId,
      title: `Seeded notification ${index}`,
      message: `Seeded message ${index}`,
      destination,
      createdAt,
      readAt: readSet(index) ? createdAt : null,
    })),
  );
}
