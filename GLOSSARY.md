# Notifications

The Notifications context provides each authenticated user with a durable in-app inbox for product events, including unread state and live updates across sessions.

## Language

**Notification**:
A user-facing inbox item created for one recipient from a trusted product event. It contains a title, plain-text message, creation time, and optionally a safe in-app destination.
_Avoid_: Alert (unless referring to an operational alert)

**Inbox**:
The collection of notifications belonging to one user, with independently maintained read state.
_Avoid_: Feed

**Product event**:
A trusted, versioned statement that something meaningful happened in the product, with a stable event ID and one or more intended recipients.
_Avoid_: Notification (the event is the cause; the notification is the recipient-facing item)

**Recipient**:
A registered Clerk user identified by their stable Clerk user ID who is named to receive a notification from a product event.
_Avoid_: Target user

**Outbox**:
A durable record of accepted product-event work awaiting notification processing, committed atomically with the producer's change or through the producer's own durable handoff.
_Avoid_: Queue (for the durable acceptance record)

**Delivery**:
The durable unit of work for one Recipient of one accepted Product event: an event–recipient pair that is pending, delivered, or terminal. Its state decides whether the Recipient's Notification has been created and whether the event is complete.
_Avoid_: Job, message (for the durable event–recipient work record)

**Claim**:
A short lease a delivery worker takes on a due pending Delivery so that concurrent workers do not process the same event–recipient pair twice.
_Avoid_: Lock (for the time-bounded worker reservation)

**Settle**:
To mark an accepted Product event complete once every one of its Deliveries has reached a durable Notification or a terminal failure.
_Avoid_: Finish, close (for event completion)

**Tombstone**:
A minimal, retained marker for a deleted Clerk user ID that prevents pending or retried work from recreating that user's inbox.
_Avoid_: Deleted account record

**Redrive**:
An authorized, audited operator action that reopens one terminal Delivery by its stable event–recipient identity so the delivery pass retries it. It cannot duplicate an already delivered Notification and is forbidden for a tombstoned Recipient.
_Avoid_: Retry (redrive is the deliberate operator recovery; a retry is the automatic backoff)

**Volume limit**:
A configurable bound on how many Deliveries may be accepted in a rolling window, applied before durable acceptance. A request over the limit is deferred (a retryable response) and never revokes or discards accepted work.
_Avoid_: Rate limit (the limit bounds accepted delivery work, not requests)
