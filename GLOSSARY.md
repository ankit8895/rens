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

**Tombstone**:
A minimal, retained marker for a deleted Clerk user ID that prevents pending or retried work from recreating that user's inbox.
_Avoid_: Deleted account record
