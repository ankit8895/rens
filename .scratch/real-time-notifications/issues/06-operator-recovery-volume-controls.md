# 06: Operate and recover failed notification work safely

**What to build:** Operators can inspect sanitized failure status and metrics, while authorized and audited server-side recovery can redrive eligible terminal failures without duplicate delivery or resurrecting deleted users. Configurable volume limits apply before acceptance so accepted work is never silently dropped.

**Blocked by:** 02: Make event delivery idempotent and recipient-safe; 05: Apply Clerk lifecycle and deletion rules

**Status:** ready-for-agent

- [ ] Operators can inspect durable pending/terminal work status, sanitized error metadata, and operational metrics without broad access to notification content.
- [ ] Operator-only server-side redrive is authorized and audited.
- [ ] Redrive preserves the original event–recipient identity, cannot duplicate a successful Notification, and is prohibited for tombstoned recipients.
- [ ] Configurable volume limits reject or defer work before durable acceptance with an appropriate response; already accepted work is never silently discarded or revoked.
- [ ] Persistent failures remain durable and inspectable; monitoring vendor selection remains deployment-specific.
- [ ] Automated tests verify restricted access, audit records, idempotent redrive, deleted-recipient protection, and pre-acceptance volume-limit behavior.
