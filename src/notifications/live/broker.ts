import "server-only";
import { Client } from "pg";
import { db } from "../../prisma/db";

/**
 * Why a Recipient's Inbox changed. The signal names the cause only; the
 * authoritative Inbox is always re-read from PostgreSQL, so a lost or
 * duplicated signal can never corrupt a client's view.
 */
export type InboxChangeKind = "notification" | "read-state";

/** One one-way invalidation signal addressed to a single Recipient. */
export type InboxChangeSignal = {
  recipientId: string;
  kind: InboxChangeKind;
};

export type InboxChangeHandler = (signal: InboxChangeSignal) => void;

/**
 * A process's view of the shared pub/sub. Subscribe handlers receive every
 * signal for their Recipient, including signals published by this same process:
 * PostgreSQL's LISTEN/NOTIFY broadcasts to every listening connection.
 */
export type InboxSignalBroker = {
  /** Opens the LISTEN connection. Safe to call more than once. */
  start(): Promise<void>;
  /** Registers a handler for one Recipient; returns its unsubscribe. */
  subscribe(recipientId: string, handler: InboxChangeHandler): () => void;
  close(): Promise<void>;
};

/**
 * The single channel every instance LISTENs on and publishes to. Shared
 * pub/sub is what lets a change handled by one instance reach a session whose
 * SSE connection lives on another.
 */
const CHANNEL = "rens_inbox_change";

type WireSignal = {
  v: 1;
  recipientId: string;
  kind: InboxChangeKind;
};

function encodeSignal(signal: InboxChangeSignal): string {
  const wire: WireSignal = {
    v: 1,
    recipientId: signal.recipientId,
    kind: signal.kind,
  };
  return JSON.stringify(wire);
}

/**
 * Parses a channel payload defensively: a malformed or foreign payload is
 * ignored rather than allowed to throw inside the notification callback, which
 * would be fatal to the listening connection.
 */
function decodeSignal(payload: string | undefined): InboxChangeSignal | null {
  if (!payload) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null) return null;
  const wire = parsed as Partial<WireSignal>;

  if (
    wire.v !== 1 ||
    typeof wire.recipientId !== "string" ||
    wire.recipientId.length === 0 ||
    (wire.kind !== "notification" && wire.kind !== "read-state")
  ) {
    return null;
  }

  return { recipientId: wire.recipientId, kind: wire.kind };
}

/**
 * Creates a process-local broker backed by PostgreSQL LISTEN/NOTIFY. Two
 * brokers in one process model two application instances: each owns an
 * independent connection, and a signal published on either reaches both.
 */
export function createInboxSignalBroker(): InboxSignalBroker {
  const handlers = new Map<string, Set<InboxChangeHandler>>();
  let client: Client | null = null;
  let starting: Promise<void> | null = null;
  // Set once `close()` runs. A connect that was already in flight must not
  // publish a client that no one will ever close, so the result is discarded.
  let closed = false;

  async function connect(): Promise<void> {
    const connection = new Client({
      connectionString: process.env["DATABASE_URL"]!,
    });

    connection.on("notification", (message) => {
      const signal = decodeSignal(message.payload);
      if (signal === null) return;

      const subscribers = handlers.get(signal.recipientId);
      if (subscribers === undefined) return;

      for (const handler of subscribers) {
        // A handler must not be able to break delivery to the others, and it
        // must not throw into the pg client's event loop.
        try {
          handler(signal);
        } catch {
          // Ignore: live delivery is best-effort and never authoritative.
        }
      }
    });

    connection.on("error", () => {
      // Mark the broker unstarted so the next `start()` reconnects. Existing
      // subscribers are kept; a reconnecting instance re-LISTENs for them.
      if (client === connection) {
        client = null;
        starting = null;
      }
    });

    await connection.connect();
    await connection.query(`LISTEN "${CHANNEL}"`);

    if (closed) {
      // `close()` ran while this connection was still being established; do
      // not publish it, or the pg client would leak.
      await connection.end();
      return;
    }

    client = connection;
  }

  return {
    async start() {
      if (closed) return;
      if (client !== null) return;
      if (starting === null) {
        starting = connect().catch((error: unknown) => {
          starting = null;
          throw error;
        });
      }
      await starting;
    },

    subscribe(recipientId, handler) {
      let set = handlers.get(recipientId);
      if (set === undefined) {
        set = new Set();
        handlers.set(recipientId, set);
      }
      set.add(handler);

      return () => {
        const current = handlers.get(recipientId);
        if (current === undefined) return;
        current.delete(handler);
        if (current.size === 0) handlers.delete(recipientId);
      };
    },

    async close() {
      closed = true;
      const connection = client;
      client = null;
      starting = null;
      handlers.clear();
      if (connection !== null) {
        await connection.end();
      }
    },
  };
}

/**
 * Publishes an inbox-change signal for one Recipient over the shared channel.
 * Best-effort: a failure to publish must never fail the durable change that
 * caused it, because the signal is not the source of truth. Clients recover
 * from the durable Inbox on reconnect or their periodic refresh.
 */
export async function publishInboxChange(
  recipientId: string,
  kind: InboxChangeKind,
): Promise<void> {
  const payload = encodeSignal({ recipientId, kind });

  try {
    const plan = db.raw.sql`SELECT pg_notify(${CHANNEL}, ${payload}) AS sent`
      .returnsRow({ sent: { codecId: "pg/text@1", nullable: true } })
      .build();
    await db.query(plan);
  } catch {
    // Swallowed intentionally; see the contract above.
  }
}
