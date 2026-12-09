import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: true },
  effects: [] as Array<() => void | (() => void)>,
  refreshCalls: 0,
  stops: 0,
  opened: [] as Array<{ url: string; refresh: () => void }>,
}));

vi.mock("@clerk/nextjs", () => ({ useAuth: () => harness.auth }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: () => {
      harness.refreshCalls += 1;
    },
  }),
}));
vi.mock("react", () => ({
  useEffect: (effect: () => void | (() => void)) => {
    harness.effects.push(effect);
  },
}));
vi.mock("../../app/_components/inbox-live-session", () => ({
  startInboxLiveUpdates: (options: {
    url: string;
    refresh: () => void;
  }) => {
    harness.opened.push({ url: options.url, refresh: options.refresh });
    return {
      stop: () => {
        harness.stops += 1;
      },
    };
  },
}));

import { InboxLiveUpdates } from "../../app/_components/inbox-live-updates";

/** Runs the component body then its effect, returning the unmount cleanup. */
function render(): () => void {
  harness.effects = [];
  InboxLiveUpdates();
  const cleanups = harness.effects.map((effect) => effect());
  return () => {
    for (const cleanup of cleanups) cleanup?.();
  };
}

beforeEach(() => {
  harness.auth = { isLoaded: true, isSignedIn: true };
  harness.effects = [];
  harness.refreshCalls = 0;
  harness.stops = 0;
  harness.opened = [];
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("InboxLiveUpdates", () => {
  it("opens one stream for a verified session", () => {
    render();
    expect(harness.opened.map((entry) => entry.url)).toEqual(["/inbox/stream"]);
  });

  it("opens no stream while Clerk is loading", () => {
    harness.auth = { isLoaded: false, isSignedIn: true };
    render();
    expect(harness.opened).toEqual([]);
  });

  it("opens no stream for a signed-out visitor", () => {
    harness.auth = { isLoaded: true, isSignedIn: false };
    render();
    expect(harness.opened).toEqual([]);
  });

  it("reconciles the route when the stream says the Inbox changed", () => {
    render();
    harness.opened[0]!.refresh();
    expect(harness.refreshCalls).toBe(1);
  });

  it("stops the stream on unmount", () => {
    const unmount = render();
    expect(harness.stops).toBe(0);
    unmount();
    expect(harness.stops).toBe(1);
  });
});
