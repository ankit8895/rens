import "server-only";
import { db } from "../prisma/db";
import { Delivery } from "./event";
import { lockRecipient } from "./lock";
import { isRecipientDeletedWithin } from "./recipient";

/*
 * Module contract: `operatorId` must come from a verified server-side identity
 * — an authenticated operator process, never a browser-supplied value — and
 * the module authorizes it against the configured operator allowlist. The
 * `eventId` / `recipientId` name the work to recover; neither grants access.
 */

/** The action recorded in the operator audit trail for a redrive. */
export const OPREDRIVE_ACTION = "delivery.redrive";

/**
 * The operators allowed to redrive terminal delivery work: `operatorId`s from
 * `NOTIFICATIONS_OPERATOR_IDS`, a comma-separated allowlist. Unset means no
 * one is authorized — an operator allowlist is configuration, never a default
 * built into the application.
 */
export function configuredOperatorIds(): string[] {
  const raw = process.env["NOTIFICATIONS_OPERATOR_IDS"];
  if (raw === undefined) return [];

  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/** Whether `operatorId` is a configured operator. */
export function isAuthorizedOperator(operatorId: string): boolean {
  return configuredOperatorIds().includes(operatorId);
}

export type RedriveRejectionCode =
  | "unauthorized"
  | "event_not_found"
  | "delivery_not_found"
  | "not_terminal"
  | "already_delivered"
  | "content_unavailable"
  | "recipient_deleted";

/**
 * The outcome an authorized attempt records. A redrive either reopens the pair
 * (`redriven`) or is refused with one of the rejection codes; `unauthorized` is
 * excluded because an unauthorized caller writes no audit row at all.
 */
export type AuditOutcome = RedriveRejectionCode | "redriven";

export type RedriveResult =
  | { redriven: true; eventId: string; recipientId: string }
  | { redriven: false; code: RedriveRejectionCode };

export type RedriveOptions = {
  /** Clock stamped as the pair's next attempt. Defaults to the wall clock. */
  now?: () => Date;
};

/**
 * Reopens one terminal delivery failure so the delivery pass retries it.
 *
 * This is the audited operator recovery path (spec:35–38). It:
 *
 * - refuses an `operatorId` that is not in the configured allowlist, and writes
 *   no audit row for an unauthenticated caller (there is no trustworthy actor
 *   to record);
 * - refuses a tombstoned Recipient, so recovery cannot resurrect a deleted
 *   Inbox (the same rule deletion and registration follow);
 * - reopens the pair by its stable `(eventId, recipientId)` identity, so it
 *   cannot create a second Notification for the pair;
 * - refuses a pair that is not terminal, and any pair that already has a
 *   Notification, so an already-successful delivery is never duplicated;
 * - requires the event's content to still be retained, since the pair cannot be
 *   retried once settlement has discarded it;
 * - resets the retry budget and returns the event to `pending`, so the pass
 *   retries the pair and settlement can complete the event again.
 *
 * The reopen and its audit row commit in one transaction under the per-Recipient
 * advisory lock, so a concurrent deletion is ordered and an authorized action is
 * always accounted for.
 */
export async function redriveTerminalDelivery(
  operatorId: string,
  eventId: string,
  recipientId: string,
  { now = () => new Date() }: RedriveOptions = {},
): Promise<RedriveResult> {
  if (!isAuthorizedOperator(operatorId)) {
    return { redriven: false, code: "unauthorized" };
  }

  const stamp = now();

  return db.transaction(async (tx) => {
    await lockRecipient(tx, recipientId);

    const record = async (outcome: AuditOutcome): Promise<void> => {
      await tx.orm.public.OperatorAction.create({
        operatorId,
        action: OPREDRIVE_ACTION,
        eventId,
        recipientId,
        outcome,
      });
    };

    // A deleted Recipient must never regain an Inbox; recovery is prohibited
    // for a tombstoned identity regardless of the delivery's recorded state.
    // This is the same tombstone check registration and deletion use, run in
    // this transaction so it is atomic with the reopen under the lock.
    if (await isRecipientDeletedWithin(tx, recipientId)) {
      await record("recipient_deleted");
      return { redriven: false as const, code: "recipient_deleted" as const };
    }

    const event = await tx.orm.public.ProductEventOutbox
      .select("eventId", "title", "message")
      .first({ eventId });
    if (event === null) {
      await record("event_not_found");
      return { redriven: false as const, code: "event_not_found" as const };
    }

    const delivery = await tx.orm.public.EventRecipientDelivery
      .select("status")
      .first({ eventId, recipientId });
    if (delivery === null) {
      await record("delivery_not_found");
      return { redriven: false as const, code: "delivery_not_found" as const };
    }

    if (delivery.status === Delivery.delivered) {
      await record("already_delivered");
      return { redriven: false as const, code: "already_delivered" as const };
    }

    if (delivery.status !== Delivery.terminal) {
      await record("not_terminal");
      return { redriven: false as const, code: "not_terminal" as const };
    }

    // The Notification is the durable success for this pair. Its presence means
    // the pair must not be redriven even if the delivery row disagrees (a race
    // between the write and the outcome record); reopening it would risk a
    // duplicate.
    const notification = await tx.orm.public.Notification
      .select("id")
      .first({ recipientId, eventId });
    if (notification !== null) {
      await record("already_delivered");
      return { redriven: false as const, code: "already_delivered" as const };
    }

    if (event.title === null || event.message === null) {
      // Settlement discarded the payload, so there is nothing to re-deliver.
      await record("content_unavailable");
      return { redriven: false as const, code: "content_unavailable" as const };
    }

    await tx.orm.public.EventRecipientDelivery.where({
      eventId,
      recipientId,
    }).update({
      status: Delivery.pending,
      attempts: 0,
      nextAttemptAt: stamp,
      lastErrorCode: null,
      deliveredAt: null,
    });

    // The event must be pending again so settlement re-examines it once the
    // reopened pair finishes; leave the retained content in place.
    await tx.orm.public.ProductEventOutbox.where({ eventId }).update({
      status: "pending",
      completedAt: null,
    });

    await record("redriven");
    return { redriven: true as const, eventId, recipientId };
  });
}

/** One row of the audit trail: who acted on which pair, and how it ended. */
export type OperatorActionRecord = {
  id: number;
  operatorId: string;
  action: string;
  eventId: string;
  recipientId: string;
  /** One of `AuditOutcome`; the column is text, so it is narrowed at the read. */
  outcome: AuditOutcome;
  createdAt: string;
};

/**
 * Reads recent operator actions, newest first. Content-free.
 *
 * This is a server-only operator read: it exposes every operator's audit trail
 * (who redrove which pair, and how it ended), so — like redrive itself — it must
 * be reached only from a trusted operator process, never an `app/` entrypoint.
 * The module performs no authorization of its own; the caller is responsible.
 *
 * `limit` is clamped to 1..200 the same way `listTerminalFailures` clamps its
 * page size, so a privileged read can never be unbounded.
 */
export async function listOperatorActions(
  { limit = 100 }: { limit?: number } = {},
): Promise<OperatorActionRecord[]> {
  const pageSize = Math.min(Math.max(limit, 1), 200);
  const rows = await db.orm.public.OperatorAction.select(
    "id",
    "operatorId",
    "action",
    "eventId",
    "recipientId",
    "outcome",
    "createdAt",
  )
    .orderBy((row) => row.createdAt.desc())
    .orderBy((row) => row.id.desc())
    .limit(pageSize)
    .all();

  return rows.map((row) => ({
    ...row,
    outcome: row.outcome as AuditOutcome,
    createdAt: row.createdAt.toISOString(),
  }));
}
