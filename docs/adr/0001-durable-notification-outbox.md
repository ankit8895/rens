# Use a durable PostgreSQL outbox for notification work

Notification events must not be lost between a product change and asynchronous notification processing, so producers must durably hand off work before reporting success. Use PostgreSQL outbox records, committed atomically with the producer’s change where possible (or via the producer’s own durable outbox), and poll them with retrying workers rather than relying on best-effort publishing to a separate queue. This keeps acceptance durable and idempotent while avoiding a second queue state to reconcile.
