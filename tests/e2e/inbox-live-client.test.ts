import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startInboxLiveUpdates } from "../../app/_components/inbox-live-session";

/**
 * A stand-in for the browser's EventSource: records listeners and lets a test
 * drive the events the real server emits.
 */
class FakeEventSource {
  static instances: FakeEventSource[] = [];
  readonly url: string;
  readyState = 0;
  closed = false;
  private listeners = new Map<string, Set<() => void>>();

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: () => void): void {
    let set = this.listeners.get(type);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  emit(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }

  close(): void {
    this.closed = true;
    this.readyState = 2;
  }

  static latest(): FakeEventSource {
    return FakeEventSource.instances.at(-1)!;
  }
}

beforeEach(() => {
  FakeEventSource.instances = [];
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function start(refresh: () => void, periodicMs?: number) {
  return startInboxLiveUpdates({
    url: "/inbox/stream",
    refresh,
    createEventSource: (url) => new FakeEventSource(url) as unknown as EventSource,
    // Omitted unless the test overrides it, so the module's default applies.
    ...(periodicMs === undefined ? {} : { periodicMs }),
  });
}

describe("Inbox live updates", () => {
  it("opens a stream to the given URL", () => {
    start(() => {});
    expect(FakeEventSource.latest().url).toBe("/inbox/stream");
  });

  it("refreshes authoritative state on connect", () => {
    const refresh = vi.fn();
    start(refresh);

    FakeEventSource.latest().emit("connected");

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes on an inbox-change signal", () => {
    const refresh = vi.fn();
    start(refresh);

    FakeEventSource.latest().emit("inbox-change");

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes again after a reconnect", () => {
    const refresh = vi.fn();
    start(refresh);

    // A dropped connection alone does not refresh: the browser owns reconnecting.
    FakeEventSource.latest().emit("error");
    expect(refresh).not.toHaveBeenCalled();

    // The browser reopens the stream, and the reconnect reconciles from the
    // durable Inbox in case a signal was missed while it was down.
    FakeEventSource.latest().emit("open");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("recovers a missed signal through the periodic refresh", () => {
    const refresh = vi.fn();
    // No `periodicMs`: this exercises the module's own default interval, so a
    // change to DEFAULT_PERIODIC_MS cannot pass unnoticed.
    start(refresh);

    // The connection is up but a signal is lost: no `inbox-change` arrives.
    FakeEventSource.latest().emit("open");
    const afterConnect = refresh.mock.calls.length;

    // The safety-net timer still reconciles from the durable Inbox.
    vi.advanceTimersByTime(30_000);
    expect(refresh.mock.calls.length).toBe(afterConnect + 1);
  });

  it("refreshes periodically as a safety net", () => {
    const refresh = vi.fn();
    start(refresh);

    // Pins the module's own default: not a tick before 30s…
    vi.advanceTimersByTime(29_999);
    expect(refresh).not.toHaveBeenCalled();
    // …and exactly one at 30s, then one per interval after.
    vi.advanceTimersByTime(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("stops the stream and periodic refresh when asked", () => {
    const refresh = vi.fn();
    const live = start(refresh);

    live.stop();

    expect(FakeEventSource.latest().closed).toBe(true);
    vi.advanceTimersByTime(120_000);
    expect(refresh).not.toHaveBeenCalled();
  });
});
