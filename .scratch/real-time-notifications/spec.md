# Real-Time Event-Driven Notifications

Status: ready-for-agent

## Problem Statement

Users currently have no way to see important product events in a persistent, user-specific place or notice them while using the app. The repository is a minimal Next.js starter without authentication, persistence, notification, or event-processing infrastructure, so there is no existing notification experience to rely on.

## Solution

Provide an authenticated in-app Inbox that stores a separate Notification for each Recipient of a trusted Product event. Users can browse recent or unread notifications, explicitly manage read state, and see an unread count. New activity appears promptly in connected sessions through live updates; the durable Inbox remains authoritative and allows clients to recover after missed updates or reconnects.

## User Stories

1. As an authenticated user, I want a persistent Inbox for events relevant to me, so that I can find important product updates in one place.
2. As an authenticated user, I want a notification to appear in my Inbox when trusted product code publishes an event for me, so that I learn about relevant activity.
3. As a user, I want notifications for multi-recipient events to be tracked separately for each Recipient, so that my read state is independent of other users’ state.
4. As a user, I want my Inbox ordered newest-first by notification creation time, so that recent activity is easy to find.
5. As a user, I want deterministic ordering when notification timestamps tie, so that pagination does not skip or repeat items due to ambiguous ordering.
6. As a user, I want to browse the Inbox in pages of 20 and load older notifications on demand, so that a long history remains manageable.
7. As a user, I want to switch between all notifications and unread notifications, so that I can focus on items needing attention.
8. As a user, I want the unread filter applied before pagination, so that each page contains only unread notifications.
9. As a user, I want an unread-count badge showing my total unread notifications across the whole Inbox, so that I can see outstanding activity regardless of the current page or filter.
10. As a user, I want to mark an individual notification read, so that I can track what I have reviewed.
11. As a user, I want to mark an individual notification unread again, so that I can return to an item later.
12. As a user, I want to mark all notifications currently in my Inbox as read, so that I can clear my unread backlog efficiently.
13. As a user, I want notifications created after a mark-all operation’s server-side cutoff to remain unread, so that new activity is not accidentally cleared.
14. As a user, I want read-state changes reflected across my tabs and devices, so that my Inbox stays consistent across sessions.
15. As a user, I want opening or following a notification not to mark it read automatically, so that read state changes only when I explicitly choose.
16. As a user, I want an optional in-app destination on a notification, so that I can navigate to the relevant product content.
17. As a user, I want notification text rendered as plain text and links restricted to safe same-origin app paths, so that content cannot inject markup or unexpectedly navigate me externally.
18. As a user, I want distinct loading, empty, and error states, so that I can tell whether my Inbox is empty, still loading, or temporarily unavailable.
19. As a user, I want my Inbox and notification preferences to remain consistent after refresh or reconnect, so that transient connectivity does not lose my state.
20. As a trusted product event producer, I want to publish through a typed server-only interface, so that browser clients cannot forge notifications.
21. As a trusted producer, I want durable acceptance before receiving success, so that an accepted event is not silently lost if processing or delivery fails.
22. As a trusted producer, I want to retry an accepted event with the same stable ID and identical envelope, so that transient failures do not create duplicate notifications.
23. As a trusted producer, I want event IDs to be globally unique and event types and payload schemas to be explicitly versioned, so that retries and future contract evolution are unambiguous.
24. As a trusted producer, I want recipient order to be irrelevant to event identity, so that equivalent retries are accepted even if recipient IDs arrive in another order.
25. As a trusted producer, I want reuse of an event ID with changed recipients or content to be rejected and surfaced as a conflict, so that a retry cannot overwrite or partially alter accepted work.
26. As a trusted producer, I want empty or duplicate recipient lists, invalid content, unsafe links, unsupported schema versions, and oversize fields rejected before acceptance, so that invalid work does not become poison queue state.
27. As a trusted producer, I want a configured maximum recipient count per event, so that bulk audiences are split into bounded events rather than unbounded work.
28. As a trusted producer, I want per-event title and message size limits, so that producer contracts and storage have explicit bounds.
29. As a trusted producer, I want each recipient registered before publishing, so that valid recipients are not misclassified as unknown due to a lagging local registry.
30. As a trusted producer, I want a durable event with one invalid recipient to remain accepted while that recipient is recorded as terminal and other recipients continue independently, so that one bad recipient does not block valid deliveries.
31. As a notification worker, I want to process each event-recipient pair independently, so that a transient or permanent failure for one Recipient does not block other recipients.
32. As a notification worker, I want transient failures retried with backoff, so that temporary service failures eventually recover without losing accepted work.
33. As a notification worker, I want permanent recipient failures recorded as terminal and not retried automatically, so that invalid or deleted identities do not create endless work.
34. As an operator, I want an event considered complete only when every recipient has a durable notification or a recorded terminal failure, so that pending work is visible until resolved.
35. As an operator, I want failed work status, metrics, and sanitized error metadata to be inspectable, so that I can diagnose persistent failures without broadly exposing notification content.
36. As an authorized operator, I want to explicitly redrive a terminal recipient failure after correcting its cause, so that recoverable failures can be resolved deliberately.
37. As an authorized operator, I want redrive actions audited and restricted to operator-only server-side processes, so that recovery does not expose privileged controls to ordinary users.
38. As an operator, I want redrive to preserve event-recipient identity and never duplicate an already delivered Inbox item, so that recovery remains idempotent.
39. As a user, I want only my authenticated Clerk identity to grant access to my Inbox, so that I cannot read or mutate another user’s notifications by changing a client-supplied ID.
40. As a user, I want deleted-account data removed from active notification systems, so that notifications are not retained in the live product after account deletion.
41. As an operator, I want a minimal tombstone retained for a deleted Clerk user ID, so that delayed or retried work cannot recreate a deleted Inbox.
42. As an operator, I want deletion to purge recipient-specific pending work and notification content while allowing other recipients’ work to continue, so that account deletion does not disrupt unrelated users.
43. As a user, I want the Inbox available across multiple application instances, so that horizontal deployment does not strand live updates on one instance.
44. As a user, I want connected sessions to receive near-immediate inbox-change signals, so that new notifications and read-state changes appear without manual refresh in normal operation.
45. As a user, I want reconnecting or periodically refreshing clients to fetch authoritative Inbox state and unread count, so that dropped or duplicated live signals do not leave my view incorrect.

## Implementation Decisions

- Establish a Notifications context that creates a durable, user-specific Inbox with independently tracked Notification read state.
- Use Clerk for authentication and the stable Clerk user ID as the Recipient identity. Verify sessions server-side and derive Inbox ownership from the authenticated identity; do not accept a browser-supplied owner ID as authorization.
- Maintain a minimal local Recipient registry from Clerk lifecycle webhooks and verified authenticated sessions. Producers must ensure Recipient registration before publishing. Unknown IDs at processing time are terminal invalid-recipient failures.
- Add idempotent handling for Clerk user creation/update/deletion lifecycle events. On deletion, remove active Inbox data and recipient-specific pending work, retain only a minimal tombstone indefinitely, and prevent all pending work and redrive from recreating that identity. A tombstoned identity that still holds a valid session sees a deleted-account state in the Inbox rather than an Activate form the tombstone would refuse. Encrypted backups may retain copies until the documented backup-retention period expires.
- Use PostgreSQL for durable notification, recipient, outbox, and processing state. The durable outbox is the work queue; workers poll and claim records safely across multiple workers and retry transient failures with backoff.
- Trusted server-side product code publishes through a typed internal API, never a browser-callable endpoint. Durable acceptance must occur before success: use a transaction shared with the producer’s product change where possible, otherwise require the producer’s own durable outbox. Do not claim reliable acceptance for a best-effort separately committed request.
- Define a versioned event envelope containing a globally unique stable event ID, stable namespaced event type, schema version, one or more unique registered Clerk recipient IDs, title, plain-text message, and optional destination. Producers supply content; the Notifications context stores and delivers it without product-specific templates. Recipients share event content; use separate events when content differs.
- Validate event shape, supported schema version, non-empty text, explicit title/message size limits, recipient uniqueness, a non-empty recipient set, a configured maximum recipient count, and a safe in-app destination before durable acceptance. Destinations must be same-origin paths beginning with exactly one slash; reject schemes, protocol-relative paths, and control characters. Invalid envelopes are rejected without enqueueing work or retaining invalid notification text in operational logs.
- Normalize recipient order before comparing event retries. A retry with the same event ID and identical envelope is a no-op; changed recipients or content for an existing event ID is a conflict. Deduplicate per event-recipient pair. Recipient processing is independent; transient failures remain pending, permanent failures become inspectable terminal outcomes, and the event is complete only once every recipient has durable success or terminal failure.
- Retain minimal event-level deduplication records indefinitely as keyed, non-reversible envelope digests with a key-version identifier. Keep required payload only while processing/recovery requires it; discard raw payload and notification content when no longer needed. Preserve verification of historical digests across key rotation. Do not keep recipient lists or reconstructable content in the event-level digest record.
- Support authorized, audited operator-only redrive for terminal recipient failures after correction. Redrive retains the original event ID and event-recipient identity, cannot duplicate an already delivered notification, and is forbidden for tombstoned recipients. Provide sanitized status/error metadata and operational metrics; defer the monitoring vendor. Apply configurable volume limits before acceptance, return an appropriate rejection or retryable response, and never silently revoke or discard accepted work.
- Persist a Notification per event-recipient pair with title, plain-text message snapshot, optional safe app-relative destination, inbox creation time, and read state. Use inbox creation time for display and ordering, not original event time; use a stable unique tie-breaker for cursor pagination. There is no automatic expiry or user deletion. Notifications remain available while the account exists and are removed on account deletion.
- Provide an authenticated Inbox API for newest-first cursor pagination (initial page size 20), all/unread filtering applied before pagination, global unread count, individual read/unread mutations, and mark-all-as-read. Mark-all applies to notifications existing at a server-side cutoff; later arrivals remain unread. The latest committed explicit read-state mutation wins.
- Provide an Inbox entry point in app navigation with an unread badge. Opening/following an item does not implicitly mark it read. Show distinct loading, empty, and error states. Users have no per-event preferences, snooze, dismissal, or deletion in v1.
- Use Server-Sent Events for one-way live inbox-change invalidation signals and ordinary authenticated HTTP for reads and mutations. Use shared pub/sub fan-out across all app instances. SSE is best-effort and not replayed; clients fetch authoritative Inbox and unread count on connect/reconnect and after signals, with a modest periodic refresh safety net. Aim for delivery within a few seconds in normal operation without a hard latency SLA.
- Keep the deployment design portable; no hosting, pub/sub, or monitoring vendor has been selected.

## Testing Decisions

- Tests should verify externally observable behavior at the highest practical seam, not internal module structure, SQL details, or worker implementation. Prefer one end-to-end application boundary covering trusted event publishing and authenticated Inbox interactions.
- Use controlled test infrastructure for Clerk identity, PostgreSQL, and shared pub/sub. Exercise two application instances for cross-instance SSE invalidation. Simulate transient and permanent errors, retries, duplicate delivery, deletion races, and missed/delayed live signals.
- Verify an accepted event produces one durable Notification per registered Recipient; exact retries do not duplicate; conflicting event-ID reuse and invalid envelopes are rejected; different recipient outcomes remain independent; completion waits for terminal outcomes; and redrive is authorized, audited, and idempotent.
- Verify authenticated users can only access their own Inbox; Clerk deletion purges active data, leaves a tombstone, blocks pending work/redrive resurrection, and does not prevent delivery to other recipients.
- Verify newest-first deterministic cursor pagination, unread filtering before pagination, page size, global unread counts, individual read/unread updates, mark-all cutoff semantics, cross-session state updates, and the rule that opening an item does not mark it read.
- Verify SSE signals cause clients to reconcile from the authoritative Inbox, multi-instance fan-out reaches sessions on other instances, missed signals recover through reconnect/periodic fetch, and loading/empty/error states are distinguishable.
- Verify safe same-origin link validation, plain-text rendering, configured content and recipient limits, rate/volume rejection before acceptance, sanitized operator diagnostics, and no silent loss of accepted work.
- There is no existing project-owned test suite or analogous application test prior art in the repository. Establish the end-to-end seam and supporting test infrastructure as part of implementation.

## Out of Scope

- Email, SMS, mobile push, or other external notification channels.
- Product-specific event catalogs, recipient inference/rules, content templates, or event grouping.
- User-level notification preferences, per-event mute, snooze, dismissal, or user-driven deletion.
- Automatic notification expiry or a fixed retention period while the account remains active.
- Authentication/account creation design beyond Clerk integration and identity lifecycle needed by notifications.
- A specific hosting, pub/sub, queue vendor, or monitoring/alerting vendor.
- Hard latency SLA, strict event-processing order, replay of missed SSE messages, or exactly-once live delivery.
- Administrative browsing of user Inboxes.

## Further Notes

- The repository is currently a minimal Next.js starter and has no existing auth, database, notification, event processing, or application test infrastructure. Implementing this feature includes establishing those foundations.
- Follow the Notifications vocabulary in the project glossary. The durable PostgreSQL outbox and shared SSE fan-out decisions are recorded in the existing ADRs.
