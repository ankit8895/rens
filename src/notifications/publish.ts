import "server-only";
import { db } from "../prisma/db";
import {
  normalizeRecipients,
  notificationLimits,
  type ProductEvent,
  type PublishResult,
  validateProductEvent,
} from "./event";
import {
  currentDigestKey,
  digestKeys,
  envelopeDigestAtVersion,
  envelopeDigestFor,
} from "./digest";
import { lockRecipient } from "./lock";
import { checkVolumeBudget, type VolumeLimits } from "./volume";

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "sqlState" in error &&
    (error as { sqlState?: unknown }).sqlState === "23505"
  );
}

/**
 * Durably accepts a trusted Product event. Acceptance writes the outbox record
 * and one pending delivery per Recipient in a single transaction, so accepted
 * work is not lost if later processing fails. Delivery happens later (see
 * /delivery).
 *
 * Idempotency:
 * - An exact retry (same event ID, same normalized envelope) is a no-op that
 *   reports acceptance again.
 * - Reusing an event ID with changed recipients or content is rejected as a
 *   conflict and leaves the accepted work untouched.
 */
export async function publishProductEvent(
  event: ProductEvent,
  options: PublishOptions = {},
): Promise<PublishResult> {
  try {
    return await acceptEvent(event, options);
  } catch (error) {
    // A concurrent acceptance of the same event ID may have won the unique
    // insert. Re-evaluate; an identical concurrent retry is still a no-op.
    if (!isUniqueViolation(error)) throw error;
    return acceptEvent(event, { ...options, checkOnly: true });
  }
}

export type PublishOptions = {
  /**
   * Clock used for the volume window. Defaults to the wall clock; a test pins
   * it to exercise the limit deterministically.
   */
  now?: () => Date;
  /**
   * Volume limits to apply. Defaults to the configured limits; a test can pin
   * them, the same way it pins the clock or the delivery strategy.
   */
  volume?: VolumeLimits;
};

async function acceptEvent(
  event: ProductEvent,
  {
    checkOnly = false,
    now = () => new Date(),
    volume: volumeOverride,
  }: { checkOnly?: boolean } & PublishOptions = {},
): Promise<PublishResult> {
  const limits = notificationLimits();
  const invalidCode = validateProductEvent(event, limits);
  if (invalidCode) {
    return { accepted: false, code: invalidCode };
  }

  const recipients = normalizeRecipients(event.recipients);
  const keys = digestKeys();
  const key = currentDigestKey(keys);
  const digest = envelopeDigestFor(event, key);

  return db.transaction(async (tx) => {
    const existing = await tx.orm.public.ProductEventOutbox
      .select("eventId", "envelopeDigest", "digestKeyVersion")
      .first({ eventId: event.eventId });

    if (existing) {
      // A record with no stored digest predates this contract (ticket 01) and
      // cannot be compared; reuse of its event ID is a conflict, never a silent
      // re-accept, since the content may differ.
      if (existing.envelopeDigest === null) {
        return { accepted: false as const, code: "conflicting_event" as const };
      }

      // The digest for this retry, recomputed under the version the record
      // stored. If that key is gone, identity cannot be re-derived: treat it as
      // a conflict rather than silently re-accepting different content.
      const storedVersion = existing.digestKeyVersion;
      const retryDigest =
        storedVersion === null
          ? digest
          : envelopeDigestAtVersion(event, storedVersion, keys);
      const identical = retryDigest !== null && retryDigest === existing.envelopeDigest;

      return identical
        ? { accepted: true as const, eventId: event.eventId }
        : { accepted: false as const, code: "conflicting_event" as const };
    }

    if (checkOnly) {
      // The insert raced and lost, yet this retry's envelope cannot be confirmed
      // against a stored record yet (the winner is mid-commit). Re-read once
      // more outside the racing statement; if still absent, reject rather than
      // assume identity.
      const settled = await tx.orm.public.ProductEventOutbox
        .select("envelopeDigest", "digestKeyVersion")
        .first({ eventId: event.eventId });
      if (settled === null) {
        return { accepted: false as const, code: "conflicting_event" as const };
      }
      const settledDigest = envelopeDigestAtVersion(
        event,
        settled.digestKeyVersion ?? key.version,
        keys,
      );
      return settledDigest !== null && settledDigest === settled.envelopeDigest
        ? { accepted: true as const, eventId: event.eventId }
        : { accepted: false as const, code: "conflicting_event" as const };
    }

    // Volume limits are checked after idempotency: an exact retry of an
    // already-accepted event is a no-op and must never be deferred, while a
    // genuinely new request that would exceed the window is rejected before
    // anything is written. The acceptance instant is read once and stamped onto
    // the delivery rows, so the window this request occupies is measured on the
    // same clock that decides whether it fits.
    const acceptedAt = now();
    const volume = await checkVolumeBudget(
      tx,
      recipients.length,
      acceptedAt,
      volumeOverride,
    );
    if (!volume.allowed) {
      return {
        accepted: false as const,
        code: "volume_exceeded" as const,
        retryAfterMs: volume.retryAfterMs,
      };
    }

    // Serialize with registration and deletion for every named Recipient. A
    // deletion that raced this publish would otherwise purge first and commit
    // while this transaction still saw the Recipient row, then insert delivery
    // work the purge never saw. Taking the same per-identity advisory lock (in
    // a stable order, so two publishes cannot deadlock each other) makes the
    // read-then-insert atomic with respect to deletion: whichever commits
    // last sees the other's effect.
    for (const recipientId of [...recipients].sort()) {
      await lockRecipient(tx, recipientId);
    }

    const registered = await tx.orm.public.Recipient.select("id")
      .where((recipient) => recipient.id.in(recipients))
      .all();
    if (registered.length !== recipients.length) {
      return { accepted: false as const, code: "invalid_recipient" as const };
    }

    await tx.orm.public.ProductEventOutbox.create({
      eventId: event.eventId,
      eventType: event.eventType,
      schemaVersion: event.schemaVersion,
      envelopeDigest: digest,
      digestKeyVersion: key.version,
      status: "pending",
      title: event.title,
      message: event.message,
      destination: event.destination ?? null,
    });

    await tx.orm.public.EventRecipientDelivery.createAll(
      recipients.map((recipientId) => ({
        eventId: event.eventId,
        recipientId,
        // Stamped from the acceptance clock so the volume window and the
        // rows it counts share one clock (see the volume check above).
        createdAt: acceptedAt,
        nextAttemptAt: acceptedAt,
      })),
    );

    return { accepted: true as const, eventId: event.eventId };
  });
}
