# Deliver accepted events through durable per-recipient work

A product event is accepted as one durable outbox record plus one durable
`EventRecipientDelivery` pending row per Recipient, all committed in a single
transaction. Acceptance and delivery are therefore separate: publishing never
writes a Notification, and a worker pass (`processNotificationDeliveries`)
claims due rows, writes the Notification, and records the outcome.

We chose this over writing Notifications synchronously at publish time because
the ticket requires each event-recipient pair to be processed independently with
transient retries, backoff, and terminal permanent failures, and because work
must survive a partial failure after acceptance. A single synchronous write
cannot retry one Recipient without blocking the others, and cannot represent a
Recipient still pending after the event has been accepted.

Consequences:

- The `EventRecipientDelivery` row, not the Notification, is the unit of work.
  It carries `status` (`pending` / `delivered` / `terminal`), `attempts`,
  `nextAttemptAt` (backoff), and a sanitized `lastErrorCode`.
- A claim reserves due rows with a lease (`nextAttemptAt` set into the near
  future under `FOR UPDATE SKIP LOCKED`), so concurrent workers do not process
  the same pair twice. The `(recipientId, eventId)` unique constraint on
  Notification makes a repeated delivery a no-op anyway.
- An event is complete only when every Recipient has a durable Notification or a
  terminal outcome. Once every Recipient succeeded, the raw title/message are
  nulled; an event that completed with a terminal failure keeps its content so
  redrive can re-deliver it. The keyed envelope digest and event identity are
  always retained for deduplication.
- The last permitted transient failure becomes terminal, so a persistent fault
  cannot spin forever. This caps automatic retries rather than losing work: the
  delivery stays durable and inspectable, and operator redrive (ticket 06)
  reopens a terminal row by its stable event-recipient identity without
  duplicating the Notification.
- Settlement sweeps every event still marked pending after each pass, not only
  the events claimed in that pass. An event whose last delivery finished but
  whose settle was interrupted is completed on a later pass instead of being
  stranded.
- A Recipient deleted after acceptance is a permanent failure: the delivery
  records a terminal `invalid_recipient` outcome, its Inbox is not recreated, and
  other Recipients continue.

Supersedes the delivery half of ticket 01's synchronous publish; the durable-handoff
decision in [ADR-0001](0001-durable-notification-outbox.md) still holds.
