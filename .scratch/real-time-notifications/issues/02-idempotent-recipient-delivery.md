# 02: Make event delivery idempotent and recipient-safe

**What to build:** Producers can publish validated, versioned Product events with stable IDs; exact retries do not duplicate Notifications, conflicting event-ID reuse is rejected, and each Recipient’s delivery outcome is processed independently with transient retries and terminal permanent failures.

**Blocked by:** 01: Deliver a trusted Product event to an authenticated Inbox

**Status:** ready-for-agent

- [ ] Event envelopes include a globally unique stable event ID, stable namespaced event type, schema version, unique non-empty registered recipients, title, plain-text message, and optional safe app-relative destination.
- [ ] Invalid/unsupported envelopes, duplicate recipients, oversized content, and recipient counts above the configured maximum are rejected before durable acceptance.
- [ ] Recipient order is normalized; identical event-ID retries are no-ops, and reuse with changed recipients or content is rejected as a conflict.
- [ ] Each event–recipient pair is deduplicated and processed independently; transient failures retry with backoff and permanent recipient failures become terminal without blocking other recipients.
- [ ] Event-level deduplication is retained as a minimal keyed digest with key-version support; raw payload is discarded when no longer needed for processing/recovery.
- [ ] Automated tests verify idempotency, validation, conflict behavior, independent recipient outcomes, retries, and completion only after all recipients reach durable success or terminal failure.
