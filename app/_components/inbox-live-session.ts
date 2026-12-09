/**
 * Framework-agnostic live-update controller for the Inbox.
 *
 * It owns the SSE connection and decides *when* the caller should reconcile
 * from the authoritative Inbox: on connect, after an invalidation signal,
 * after a reconnect, and on a modest periodic timer. It never trusts the
 * stream as a data source, so a dropped, duplicated, or missed message only
 * costs a refetch.
 *
 * Kept free of React and `EventSource` globals so it can be unit-tested in
 * Node; the browser and test supply the event source.
 */

export type InboxLiveOptions = {
  /** The authenticated SSE endpoint, such as `/inbox/stream`. */
  url: string;
  /** Refetch the authoritative Inbox and unread count. */
  refresh: () => void;
  /** Injected event-source factory (defaults to the browser's EventSource). */
  createEventSource?: (url: string) => EventSource;
  /**
   * Periodic safety-net interval. A change whose signal was missed is picked
   * up here. Defaults to 30 seconds.
   */
  periodicMs?: number;
};

export type InboxLiveSession = {
  /** Closes the stream and stops the periodic refresh. Safe to call twice. */
  stop(): void;
};

const DEFAULT_PERIODIC_MS = 30_000;

export function startInboxLiveUpdates({
  url,
  refresh,
  createEventSource = (target) => new EventSource(target),
  periodicMs = DEFAULT_PERIODIC_MS,
}: InboxLiveOptions): InboxLiveSession {
  let connection: EventSource | null = null;
  let stopped = false;

  const ticker = setInterval(() => {
    if (!stopped) refresh();
  }, periodicMs);

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    clearInterval(ticker);
    connection?.close();
    connection = null;
  };

  const connectionHandlers = (source: EventSource): void => {
    // The stream is never a data source: every event is a cue to refetch the
    // authoritative Inbox. `connected` reconciles immediately instead of
    // waiting for a first change; `inbox-change` is an invalidation signal;
    // `open` fires on every successful (re)connection, covering a signal that
    // was missed while the connection was down.
    const reconcile = (): void => {
      if (!stopped) refresh();
    };

    source.addEventListener("connected", reconcile);
    source.addEventListener("inbox-change", reconcile);
    source.addEventListener("open", reconcile);

    // `error` may mean a transient drop (the browser will retry) or a closed
    // stream; either way the periodic timer is the backstop, so do not
    // reconnect by hand here.
  };

  try {
    connection = createEventSource(url);
    connectionHandlers(connection);
  } catch {
    // A failed connection still leaves the periodic refresh running.
    connection = null;
  }

  return { stop };
}
