# Use SSE with shared fan-out for live inbox updates

The inbox needs to stay current across sessions and multiple application instances, but live messages are not the durable source of truth. Use Server-Sent Events to send inbox-change signals, fanned out through shared pub/sub across instances; clients refetch the authenticated inbox and unread count from PostgreSQL-backed APIs on connection, reconnection, and signals, with periodic refresh as a safety net. This avoids requiring bidirectional sockets or replaying transient messages, while the persistent inbox provides recovery.
