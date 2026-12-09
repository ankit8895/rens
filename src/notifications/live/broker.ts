import "server-only";
import { Client } from "pg";
import { db } from "../../prisma/db";

/*
 * Module contract: every `recipientId` this module accepts — `subscribe` and
 * `publishInboxChange` alike — must be a verified Clerk user ID from a
 * server-side `auth()` session, never a client-supplied identity. The module
 * authenticates nothing itself; a caller that passed someone else's ID would
 * subscribe to, or signal, that Recipient's sessions.
 */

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
  /**
   * Opens the LISTEN connection. Safe to call more than once.
   *
   * Rejects when the connection cannot be established. A connection lost later
   * is not retried here: `onDisconnect` reports it, and the owner decides (the
   * SSE route ends its stream so the browser reconnects into a fresh broker).
   */
  start(): Promise<void>;
  /**
   * Registers a handler for one Recipient; returns its unsubscribe.
   * `recipientId` must be a verified Clerk user ID (see the module contract).
   */
  subscribe(recipientId: string, handler: InboxChangeHandler): () => void;
  /**
   * Registers a handler called at most once, if the live connection is lost
   * while it was established. The broker does not reconnect itself; the handler
   * is how the owner learns that its stream can no longer receive signals.
   */
  onDisconnect(handler: () => void): void;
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
  const disconnectHandlers = new Set<() => void>();
  let client: Client | null = null;
  let starting: Promise<void> | null = null;
  // Set once the broker stops serving — by `close()`, or by losing its live
  // connection. It is terminal either way: the owner replaces the broker rather
  // than asking this one to reconnect. A connect already in flight must not
  // publish a client that no one will ever close, so the result is discarded.
  let stopped = false;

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
      // `client` is assigned only after LISTEN succeeds, so a connection that
      // never went live is not this broker's live connection: `start()` rejects
      // for its owner instead, and there is no disconnect to report.
      if (client !== connection) return;

      // The live connection is gone and its socket is unusable. Retire this
      // broker, then report the loss; the owner decides what replaces it and
      // this broker never reconnects.
      stopped = true;
      client = null;
      starting = null;
      void connection.end().catch(() => {
        // Already torn down by the failure itself.
      });

      const listeners = [...disconnectHandlers];
      disconnectHandlers.clear();
      for (const listener of listeners) {
        try {
          listener();
        } catch {
          // A listener must not throw into the pg client's event loop.
        }
      }
    });

    await connection.connect();
    await connection.query(`LISTEN "${CHANNEL}"`);

    if (stopped) {
      // `close()` ran (or the connection was lost) while this connection was
      // still being established; do not publish it, or the pg client would leak.
      await connection.end();
      return;
    }

    client = connection;
  }

  return {
    async start() {
      if (stopped) return;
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

    onDisconnect(handler) {
      // Register before `start()` so a failure during connect cannot be missed.
      if (stopped) return;
      disconnectHandlers.add(handler);
    },

    async close() {
      stopped = true;
      const connection = client;
      client = null;
      starting = null;
      handlers.clear();
      disconnectHandlers.clear();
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
 *
 * `recipientId` must be a verified Clerk user ID (see the module contract):
 * the signal is delivered to every session subscribed under that ID.
 */
export async function publishInboxChange(
  recipientId: string,
  kind: InboxChangeKind,
): Promise<void> {
  const payload = encodeSignal({ recipientId, kind });

  try {
    // `pg_notify` answers `void`; node-pg surfaces that as an empty string, so
    // the column is declared nullable text only to keep the plan row-typed.
    const plan = db.raw.sql`SELECT pg_notify(${CHANNEL}, ${payload}) AS notified`
      .returnsRow({ notified: { codecId: "pg/text@1", nullable: true } })
      .build();
    await db.query(plan);
  } catch {
    // Swallowed intentionally; see the contract above.
  }
}
